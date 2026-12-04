using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace Clothesline {
  public enum RackEdge { Top, Left, Right, Bottom }

  public partial class RackWindow {
    const double HorizontalWidth = 1100, SideWidth = 304, SideHeight = 880;
    const double TopHeight = 330, BottomHeight = 378;
    static readonly TimeSpan HideDelay = TimeSpan.FromSeconds(3);
    readonly System.Diagnostics.Stopwatch edgeClock = System.Diagnostics.Stopwatch.StartNew();
    RackEdge rackEdge;
    Forms.Screen rackScreen;
    Point rackOrigin, dragStart;
    Vector dragGrip;
    Size rackExtent;
    double rackScale, logicalHeight;
    bool edgeParked, edgeHiding, edgeWasHot, rackDragging, rackMoved, rackOnWheels;
    TimeSpan? pointerLeftAt;

    static bool IsSide(RackEdge edge) { return edge == RackEdge.Left || edge == RackEdge.Right; }
    Matrix DesktopPixels {
      get {
        var source = PresentationSource.FromVisual(this);
        return source == null ? Matrix.Identity : source.CompositionTarget.TransformToDevice;
      }
    }
    Point CursorInDesktop(Drawing.Point position) {
      var fromDevice = DesktopPixels; fromDevice.Invert();
      return fromDevice.Transform(new Point(position.X, position.Y));
    }
    Forms.Screen ScreenAt(Point p) {
      p = DesktopPixels.Transform(p);
      return Forms.Screen.FromPoint(new Drawing.Point((int)p.X, (int)p.Y));
    }
    Rect ScreenArea(Forms.Screen screen) {
      var fromDevice = DesktopPixels; fromDevice.Invert();
      var work = screen.WorkingArea;
      return new Rect(fromDevice.Transform(new Point(work.Left, work.Top)), fromDevice.Transform(new Point(work.Right, work.Bottom)));
    }

    internal static RackEdge? EdgeAt(Point cursor, Rect area, double distance) {
      double[] gaps = { cursor.Y - area.Top, cursor.X - area.Left, area.Right - cursor.X, area.Bottom - cursor.Y };
      int closest = 0;
      for (int i = 1; i < gaps.Length; i++) if (gaps[i] < gaps[closest]) closest = i;
      return gaps[closest] <= distance ? (RackEdge?)closest : null;
    }

    void SizeRack(Rect area) {
      if (IsSide(rackEdge)) {
        rackScale = Math.Min(prefs.scale, Math.Min(area.Width / SideWidth, area.Height / 390));
        logicalWidth = SideWidth;
        logicalHeight = Math.Min(SideHeight, area.Height / rackScale);
      } else {
        logicalHeight = rackOnWheels ? BottomHeight : TopHeight;
        rackScale = Math.Min(prefs.scale, Math.Min(area.Width / 540, area.Height / logicalHeight));
        logicalWidth = Math.Min(HorizontalWidth, area.Width / rackScale);
      }
      root.Width = logicalWidth; root.Height = logicalHeight;
      var zoom = root.LayoutTransform as ScaleTransform;
      if (zoom == null || zoom.ScaleX != rackScale) root.LayoutTransform = new ScaleTransform(rackScale, rackScale);
      rackExtent = new Size(logicalWidth * rackScale, logicalHeight * rackScale);
      LayoutRack();
    }

    void PositionRack(Forms.Screen screen, RackEdge edge, Point origin, bool keepCenter = false) {
      var area = ScreenArea(screen);
      var previousExtent = rackExtent;
      rackScreen = screen; rackEdge = edge;
      double floorScale=Math.Min(prefs.scale,Math.Min(area.Width/540,area.Height/BottomHeight));
      double lowerArea=(area.Height-BottomHeight*floorScale)*.75;
      rackOnWheels = edge == RackEdge.Bottom || edge == RackEdge.Top && origin.Y > area.Top + Math.Max(0,lowerArea);
      SizeRack(area);
      if (keepCenter) {
        if (IsSide(edge)) origin.Y += (previousExtent.Height - rackExtent.Height) / 2;
        else origin.X += (previousExtent.Width - rackExtent.Width) / 2;
      }
      origin = DesktopPlacement.Clamp(origin, area, rackExtent);
      if (edge == RackEdge.Left) origin.X = area.Left;
      if (edge == RackEdge.Right) origin.X = area.Right - rackExtent.Width;
      if (edge == RackEdge.Bottom) origin.Y = area.Bottom - rackExtent.Height;
      if (edge == RackEdge.Top && origin.Y - area.Top < 12 * rackScale) origin.Y = area.Top;
      rackOrigin = origin;
      bool suspended = edge == RackEdge.Top && !rackOnWheels;
      double drop = suspended ? origin.Y - area.Top : 0;
      Width = rackExtent.Width; Height = rackExtent.Height + drop;
      Canvas.SetTop(root, drop);
      for (int i = 0; i < suspension.Length; i++) {
        var line = suspension[i];
        line.Visibility = suspended ? Visibility.Visible : Visibility.Collapsed;
        line.X1 = line.X2 = rackExtent.Width * (i == 0 ? .15 : .85);
        line.Y1 = 0; line.Y2 = drop + 51 * rackScale;
        line.StrokeThickness = 2.5 * rackScale;
      }
      if (edgeParked) ParkRack();
      else { Left = origin.X; Top = origin.Y - drop; }
    }

    void KeepHandleVisible() {
      if (rackDragging || rackScreen == null) return;
      var screen = Forms.Screen.AllScreens.FirstOrDefault(item => item.DeviceName == rackScreen.DeviceName)
        ?? ScreenAt(new Point(rackOrigin.X + rackExtent.Width / 2, rackOrigin.Y + rackExtent.Height / 2));
      PositionRack(screen, rackEdge, rackOrigin);
    }

    void ResizeRack(double scale) {
      prefs.scale = Math.Max(.55, Math.Min(1.65, scale));
      if (rackScreen != null) PositionRack(rackScreen, rackEdge, rackOrigin, true);
    }

    void WireRackGrip(FrameworkElement grip) {
      grip.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e) {
        dragStart = CursorInDesktop(Forms.Cursor.Position);
        dragGrip = dragStart - rackOrigin;
        rackMoved = false;
        rackDragging = Mouse.Capture(root);
        e.Handled = true;
      };
    }

    void MoveRackGrip(object sender, MouseEventArgs e) {
      if (!rackDragging || e.LeftButton != MouseButtonState.Pressed) return;
      var cursor = CursorInDesktop(Forms.Cursor.Position);
      if (!rackMoved && (cursor - dragStart).Length < 5) return;
      rackMoved = true;
      var screen = ScreenAt(cursor);
      var area = ScreenArea(screen);
      var edge = EdgeAt(cursor, area, 36);
      var origin = cursor - dragGrip;
      if (edge == RackEdge.Top) origin.Y = area.Top;
      if (edge == RackEdge.Left || edge == RackEdge.Right) origin.Y = cursor.Y - Math.Min(dragGrip.Y, 45 * rackScale);
      PositionRack(screen, edge ?? RackEdge.Top, origin);
      e.Handled = true;
    }

    void EndRackGrip(object sender, MouseButtonEventArgs e) {
      if (!rackDragging) return;
      root.ReleaseMouseCapture();
      e.Handled = true;
    }

    void ZoomRack(object sender, MouseWheelEventArgs e) {
      if (rackToolbar == null || !rackToolbar.IsMouseOver || Mouse.Captured != null) return;
      if (e.Delta != 0) {
        ResizeRack(prefs.scale + e.Delta / 120d * .1);
        SaveAppearance();
      }
      e.Handled = true;
    }

    void StartAutoHide() {
      if (rackScreen == null) return;
      prefs.edgeHidden = true;
      edgeWasHot = CursorAtDockEdge(Forms.Cursor.Position);
      HideRackAtEdge();
      SaveAppearance();
    }

    void HideRackAtEdge(bool animate = true) {
      if (edgeParked || edgeHiding) return;
      pointerLeftAt = null;
      if (!animate || !IsVisible || ReducedMotion) {
        FinishRackHide();
        return;
      }
      edgeHiding = true;
      SlideRack(CurrentRackOffset(), OffscreenRackOffset(), true);
    }

    void FinishRackHide() {
      edgeHiding = false;
      edgeParked = true;
      Hide();
      rigSurface.RenderTransform = Transform.Identity;
      ParkRack();
      SetChrome(false);
    }

    Vector CurrentRackOffset() {
      var transform = rigSurface.RenderTransform.Value;
      return new Vector(transform.OffsetX, transform.OffsetY);
    }

    Vector OffscreenRackOffset() {
      switch (rackEdge) {
        case RackEdge.Left: return new Vector(-Width, 0);
        case RackEdge.Right: return new Vector(Width, 0);
        case RackEdge.Bottom: return new Vector(0, Height);
        default: return new Vector(0, -Height);
      }
    }

    void SlideRack(Vector from, Vector to, bool hiding) {
      var shift = new TranslateTransform(from.X, from.Y);
      var duration = TimeSpan.FromMilliseconds(hiding ? 240 : 170);
      var easing = new QuadraticEase { EasingMode = hiding ? EasingMode.EaseInOut : EasingMode.EaseOut };
      var x = new DoubleAnimation(from.X, to.X, duration) { EasingFunction = easing };
      var y = new DoubleAnimation(from.Y, to.Y, duration) { EasingFunction = easing };
      y.Completed += delegate {
        if (rigSurface.RenderTransform != shift) return;
        if (hiding) FinishRackHide();
        else rigSurface.RenderTransform = Transform.Identity;
      };
      rigSurface.RenderTransform = shift;
      shift.BeginAnimation(TranslateTransform.XProperty, x);
      shift.BeginAnimation(TranslateTransform.YProperty, y);
    }

    void ParkRack() {
      var fromDevice = DesktopPixels; fromDevice.Invert();
      var desktop = Forms.SystemInformation.VirtualScreen;
      var low = fromDevice.Transform(new Point(desktop.Left, desktop.Top));
      var high = fromDevice.Transform(new Point(desktop.Right, desktop.Bottom));
      Left = rackEdge == RackEdge.Left ? low.X - Width : rackEdge == RackEdge.Right ? high.X : rackOrigin.X;
      Top = rackEdge == RackEdge.Top ? low.Y - Height : rackEdge == RackEdge.Bottom ? high.Y : rackOrigin.Y;
    }

    bool CursorAtDockEdge(Drawing.Point p) {
      var bounds = rackScreen.Bounds;
      if (!bounds.Contains(p)) return false;
      switch (rackEdge) {
        case RackEdge.Left: return p.X <= bounds.Left + 2;
        case RackEdge.Right: return p.X >= bounds.Right - 3;
        case RackEdge.Bottom: return p.Y >= bounds.Bottom - 3;
        default: return p.Y <= bounds.Top + 2;
      }
    }

    void ShowDockedRack(bool pin) {
      if (pin && prefs.edgeHidden) {
        prefs.edgeHidden = false;
        SaveAppearance();
        UpdateHideButton();
      }
      bool wasParked = edgeParked;
      edgeParked = false;
      edgeHiding = false;
      pointerLeftAt = edgeClock.Elapsed;
      if (wasParked) KeepHandleVisible();
      var from = wasParked && !pin ? OffscreenRackOffset() : CurrentRackOffset();
      if (!ReducedMotion && from != new Vector()) SlideRack(from, new Vector(), false);
      else rigSurface.RenderTransform = Transform.Identity;
      Show();
      Topmost = true;
      if (pin) Activate();
      UpdateHideButton();
    }

    void WatchDockEdge(bool inside, Drawing.Point cursor) {
      if (!prefs.edgeHidden || rackScreen == null) return;
      bool atEdge = CursorAtDockEdge(cursor);
      bool entered = atEdge && !edgeWasHot;
      edgeWasHot = atEdge;
      if (edgeParked || edgeHiding) {
        if (entered) ShowDockedRack(false);
        return;
      }
      if (inside || OwnedWindows.Cast<Window>().Any(window => window.IsVisible)) {
        pointerLeftAt = null;
        return;
      }
      var now = edgeClock.Elapsed;
      if (!pointerLeftAt.HasValue) pointerLeftAt = now;
      else if (now - pointerLeftAt.Value >= HideDelay) HideRackAtEdge();
    }
  }
}
