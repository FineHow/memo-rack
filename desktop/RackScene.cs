using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using Path = System.Windows.Shapes.Path;

namespace Clothesline {
  public sealed partial class RackScene : Canvas {
    const double PaperWidth = 150, Space = 176, RailTop = 48, RowSpace = 252, SideMargin = 14;
    readonly Canvas frame = new Canvas { IsHitTestVisible = false };
    readonly Canvas arms = new Canvas { IsHitTestVisible = false };
    readonly Border rail, dragBand;
    RackEdge edge;
    bool Vertical { get { return edge == RackEdge.Left || edge == RackEdge.Right; } }
    readonly List<StackPanel> cards = new List<StackPanel>();
    bool still;
    readonly Action<string> select;
    readonly int count;
    readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(16) };
    readonly Stopwatch clock = Stopwatch.StartNew();
    Point down, last;
    double lastTime, lastFrame, gust, angle, speed;
    StackPanel arriving;
    double arrivalTime;
    bool dragged;
    string pressed;
    public double Offset { get; private set; }
    public RackScene(double width, int total, double offset, bool reduce, Action<string> onSelect, Action<string> onComplete) {
      Width=width; count=total; still=reduce; select=onSelect; complete=onComplete; ClipToBounds=true;
      Offset=offset;
      Children.Add(frame);SetZIndex(frame,-3);
      Children.Add(arms);SetZIndex(arms,-2);
      dragBand=new Border{Background=RackWindow.BrushOf("#01000000"),Cursor=Cursors.ScrollWE};
      Children.Add(dragBand);SetZIndex(dragBand,-1);
      rail=new Border { Background=RackWindow.Surface("chrome"), CornerRadius=new CornerRadius(3), Cursor=Cursors.ScrollWE };
      SetZIndex(rail,1);Children.Add(rail);
      timer.Tick+=delegate { Advance(); }; Unloaded+=delegate { timer.Stop(); CloseFloatingPaper();CloseBuddyOverlay(); };
      IsVisibleChanged+=delegate{if(!IsVisible){CancelInteraction();}else if(!still && body!=null)StartSpring();};
      LostMouseCapture+=delegate(object sender,MouseEventArgs e) { if(e.OriginalSource==this && gesture!=Gesture.Finish)ResetPaper(); };
    }
    public void CancelInteraction(){
      arriving=null;timer.Stop();if(puppet!=null&&puppet.IsMouseCaptured)puppet.ReleaseMouseCapture();if(IsMouseCaptured)ReleaseMouseCapture();ResetPaper();CloseFloatingPaper();CloseBuddyOverlay();pulling=false;flightTime=windupTime=outsideTime=smackTime=spin=impactTime=0;detached=false;bodyX=bodyY=velocityX=velocityY=headAngle=headSpeed=0;if(body!=null)DrawBuddy();timer.Stop();
    }
    public void SetReducedMotion(bool value){
      if(still==value)return;still=value;
      if(still){CancelInteraction();gust=angle=speed=0;foreach(var card in cards)if(card.RenderTransform is TransformGroup){var group=(TransformGroup)card.RenderTransform;((SkewTransform)group.Children[1]).AngleY=0;((RotateTransform)group.Children[2]).Angle=0;var scale=(ScaleTransform)group.Children[0];scale.ScaleX=scale.ScaleY;}}
      else if(IsVisible&&body!=null)StartSpring();
    }
    readonly List<RackScene> memberRigs=new List<RackScene>();
    readonly Dictionary<StackPanel,FrameworkElement> hookBacks=new Dictionary<StackPanel,FrameworkElement>();
    double ContentSpan {
      get {
        int slots = memberRigs.Count+count;
        return slots*(Vertical?RowSpace:Space);
      }
    }
    double ViewSpan { get { return Vertical ? Height-SideMargin+6 : Width-40; } }
    internal static double SideViewport(double available) {
      // Keep complete rows visible at paging stops, including the space below the photo.
      return Math.Max(1,Math.Floor((available-SideMargin+6)/RowSpace))*RowSpace+SideMargin-6;
    }
    public bool HasOverflow { get { return ContentSpan > ViewSpan; } }
    double ClampOffset(double pos){return Math.Max(0,Math.Min(pos,ContentSpan-ViewSpan));}
    public bool DeferLayout {private get;set;}
    public void ScrollTo(double offset){Offset=ClampOffset(offset);ArrangeCards();}
    public void Slide(double slots){ScrollTo(Offset+slots*(Vertical?RowSpace:Space));}
    public void Reveal(FrameworkElement item,double width){
      double first = Vertical ? GetTop(item)+(item is RackScene ? RailTop : 5) : GetLeft(item);
      double end = Vertical ? first+RowSpace-20 : first+width;
      double limit = Vertical ? Height : Width;
      double delta=first<SideMargin?first-SideMargin:Math.Max(0,end+SideMargin-limit);
      if(delta!=0){Offset=ClampOffset(Offset+delta);ArrangeCards();}
    }
    public void Configure(RackEdge placement,double width,double height) {
      if(edge==placement && Width==width && Height==height)return;
      bool wasVertical=Vertical;
      edge=placement;
      if(wasVertical!=Vertical)
        Offset=Vertical?Math.Floor(Offset/Space)*RowSpace:Math.Floor(Offset/RowSpace)*Space;
      Width=width;Height=height;
      frame.Children.Clear();
      if(Vertical) {
        SetLeft(rail,SideRailX-6);SetTop(rail,8);rail.Width=12;rail.Height=height-16;
        SetLeft(dragBand,edge==RackEdge.Left?0:width-36);SetTop(dragBand,3);dragBand.Width=36;dragBand.Height=height-6;
      } else {
        SetLeft(rail,16);SetTop(rail,RailTop);rail.Width=width-32;rail.Height=11;
        SetLeft(dragBand,16);SetTop(dragBand,RailTop);dragBand.Width=width-32;dragBand.Height=61;
        if(edge==RackEdge.Bottom)DrawCasterFrame();
      }
      rail.Cursor=dragBand.Cursor=Vertical?Cursors.ScrollNS:Cursors.ScrollWE;
      var material=(ImageBrush)rail.Background;
      material.RelativeTransform=Vertical?new RotateTransform(90,.5,.5):Transform.Identity;
      ArrangeCards();
    }
    double SideRailX { get { return edge==RackEdge.Left?16:Width-16; } }
    void DrawCasterFrame() {
      double foot=Height-22;
      double left=Width*.13,right=Width*.87;
      MetalLine(frame,left,foot-49,right,foot-49,5);
      foreach(double x in new[]{left,right}){
        MetalLine(frame,x,RailTop+6,x,foot-9,9);
        MetalLine(frame,x-24,foot-9,x+24,foot-9,7);
        foreach(double wheel in new[]{x-21,x+21}){
          MetalLine(frame,wheel,foot-8,wheel,foot,4);
          var tire=new Ellipse{Width=20,Height=20,Fill=RackWindow.BrushOf("#363A42"),Stroke=RackWindow.BrushOf("#191C23"),StrokeThickness=1.4};
          var hub=new Ellipse{Width=8,Height=8,Fill=RackWindow.BrushOf("#B7BDC5"),Stroke=RackWindow.BrushOf("#6C7683"),StrokeThickness=1};
          SetLeft(tire,wheel-10);SetTop(tire,foot-2);frame.Children.Add(tire);
          SetLeft(hub,wheel-4);SetTop(hub,foot+4);frame.Children.Add(hub);
        }
      }
    }
    static void MetalLine(Canvas layer,double x1,double y1,double x2,double y2,double thickness) {
      foreach(var stroke in new[]{RackWindow.BrushOf("#565E69"),RackWindow.BrushOf("#C2C8D0")})
        layer.Children.Add(new Line{X1=x1,Y1=y1,X2=x2,Y2=y2,Stroke=stroke,
          StrokeThickness=stroke.Color.R<100?thickness:Math.Max(1,thickness-3),
          StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round});
    }
    void ArrangeCards(){
      if(DeferLayout)return;
      if(memberSlot){foreach(var card in cards)SetLeft(card,0);return;}
      Offset=ClampOffset(Offset);
      arms.Children.Clear();
      double origin=Math.Max(Vertical?SideMargin:20,((Vertical?Height:Width)-ContentSpan)/2)-Offset;
      for(int i=0;i<memberRigs.Count;i++)PositionSlot(memberRigs[i],i,origin,true);
      for(int i=0;i<cards.Count;i++){
        var card=cards[i];
        PositionSlot(card,memberRigs.Count+i,origin,false);
        FrameworkElement back;
        if(hookBacks.TryGetValue(card,out back)){SetLeft(back,GetLeft(card));SetTop(back,GetTop(card));}
      }
      if(guestRig!=null&&memberRigs.Count>0){
        SetLeft(guestRig,GetLeft(memberRigs[0]));SetTop(guestRig,GetTop(memberRigs[0]));
      }
      PositionDialogueSpeech();
    }
    void PositionSlot(FrameworkElement item,int slot,double origin,bool member) {
      double cross = item is RackScene ? 0 : RailTop-5;
      if(Vertical) {
        double x=Width/2;
        double anchor=origin+slot*RowSpace;
        SetLeft(item,x-PaperWidth/2);
        SetTop(item,anchor-(member?RailTop:5));
        double end=member?x+(edge==RackEdge.Left?62:-62):x;
        if(anchor>=8 && anchor<=Height-8)MetalLine(arms,SideRailX,anchor+2,end,anchor+2,6);
      } else {
        SetLeft(item,origin+slot*Space+(Space-PaperWidth)/2);
        SetTop(item,cross);
      }
    }
    static void Wire(Panel layer,string shape,double width){
      var contour=Geometry.Parse(shape);
      foreach(var stroke in new[]{RackWindow.BrushOf("#414650"),RackWindow.BrushOf("#DCE0E3")}){
        layer.Children.Add(new Path{Data=contour,Stroke=stroke,StrokeThickness=layer.Children.Count%2==0?width+1.5:width,
          StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round,IsHitTestVisible=false});
      }
    }
    public void HangCompanion(FrameworkElement buddy,double size,double[] anchors,Func<string> nextTask) {
      RigBuddy(buddy,size,anchors,nextTask);
    }
    public void Hang(string id, FrameworkElement sheet) {
      var card=new StackPanel { Width=PaperWidth, Tag=id, Cursor=Cursors.Hand, RenderTransformOrigin=new Point(.5,0), RenderTransform=new TransformGroup{Children={new ScaleTransform(),new SkewTransform(),new RotateTransform()}} };
      var wire=new Grid{Width=PaperWidth,Height=58,Background=Brushes.Transparent,Tag="hanger",Cursor=Cursors.ScrollWE};
      var back=new Canvas{Width=PaperWidth,Height=58,IsHitTestVisible=false,RenderTransform=card.RenderTransform,RenderTransformOrigin=card.RenderTransformOrigin};
      Wire(back,"M65,12 C64,7 68,1 75,1",1.9);
      Wire(wire,"M75,1 C86,1 88,13 81,19 L75,23 L75,29 M75,29 L4,54 Q2,56 5,56 H145 Q148,56 145,54 Z",1.9);
      hookBacks.Add(card,back);Children.Add(back);SetTop(back,RailTop-5);SetZIndex(back,0);
      sheet.Effect=new System.Windows.Media.Effects.DropShadowEffect{Color=Color.FromRgb(50,55,65),BlurRadius=3,ShadowDepth=1,Opacity=.13};
      sheet.RenderTransformOrigin=new Point(.5,.05); sheet.RenderTransform=PaperTransform();
      sheet.MouseEnter+=delegate {Hover(sheet,true);};sheet.MouseLeave+=delegate {Hover(sheet,false);};
      card.Children.Add(wire); card.Children.Add(sheet);
      cards.Add(card); Children.Add(card); SetTop(card,RailTop-5); SetZIndex(card,3);
      ArrangeCards();
    }
    public void AnimateNewMemo(string id) {
      if (!IsVisible) return;
      var card = cards.Find(item => Equals(item.Tag,id));
      if (card == null) return;
      Reveal(card,PaperWidth);
      if (still) return;
      arriving=card;
      arrivalTime=clock.Elapsed.TotalSeconds;
      if (!timer.IsEnabled) {lastFrame=arrivalTime;timer.Start();}
    }
    protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e){
      BeginPointer(e.GetPosition(this), e.OriginalSource as DependencyObject);
      e.Handled=true;
    }
    private void BeginPointer(Point position, DependencyObject el){
      if(returningPaper)ResetPaper();
      if(gesture==Gesture.Finish)return;
      down=last=position; lastTime=clock.Elapsed.TotalSeconds; dragged=false; pressed=null;
      while(el!=null && el!=this) {
        var wire=el as Grid;if(wire!=null && Equals(wire.Tag,"hanger"))break;
        var panel=el as StackPanel;
        if(panel!=null && panel.Tag is string){pressed=(string)panel.Tag; selectedCard=panel; selectedSheet=(FrameworkElement)panel.Children[1];
          break;}
        el=VisualTreeHelper.GetParent(el);
      }
      CaptureMouse();
    }
    protected override void OnMouseMove(MouseEventArgs e){
      if(!IsMouseCaptured || e.LeftButton!=MouseButtonState.Pressed) return;
      MovePointer(e.GetPosition(this)); e.Handled=true;
    }
    private void MovePointer(Point p){
      if(!dragged && (p-down).Length<5) return;
      dragged=true;
      if(selectedSheet!=null){MoveSheet(p);return;}
      double along=Vertical?p.Y-last.Y:p.X-last.X, now=clock.Elapsed.TotalSeconds;
      Offset=ClampOffset(Offset-along); ArrangeCards();
      if(!still) {
        gust=Math.Max(-5,Math.Min(5,along/Math.Max(.008,now-lastTime)/180));
        if(!timer.IsEnabled){lastFrame=now;timer.Start();}
      }
      last=p;lastTime=now;
    }
    protected override void OnMouseLeftButtonUp(MouseButtonEventArgs e){
      if(!IsMouseCaptured)return;
      EndPointer(e.GetPosition(this));e.Handled=true;
    }
    private void EndPointer(Point p){
      if(selectedSheet!=null && dragged){FinishSheet(p);return;}
      string id=dragged?null:pressed;ReleaseMouseCapture();ResetPaper();
      if(id!=null)select(id);
    }
    string focused;
    public void FocusMemo(string id){
      if(focused==id)return;focused=id;
      foreach(var card in cards){if(card.Tag==null)continue;bool active=Equals(card.Tag,id);double size=active?1.10:1;
        var scale=(ScaleTransform)((TransformGroup)card.RenderTransform).Children[0];
        scale.ScaleX=scale.ScaleY=size;SetZIndex(card,active?5:3);
        if(active&&Mouse.Captured==null)Reveal(card,PaperWidth);
      }
    }
    void Advance(){
      double now=clock.Elapsed.TotalSeconds,dt=Math.Min(.032,now-lastFrame);lastFrame=now;
      bool springActive=StepBuddy(dt);
      speed+=(gust*240-38*angle-5.6*speed)*dt;angle+=speed*dt;gust*=Math.Exp(-11*dt);
      double elapsed=clock.Elapsed.TotalSeconds-arrivalTime;
      if(elapsed>.7)arriving=null;
      if(Math.Abs(gust)+Math.Abs(speed)+Math.Abs(angle)<.05){angle=speed=gust=0;if(!springActive&&arriving==null)timer.Stop();}
      for(int i=0;i<cards.Count;i++) {
        var card=cards[i];if(card.Tag==null)continue;
        var surface=(TransformGroup)card.RenderTransform;double sway=card==selectedCard?0:Math.Max(-19,Math.Min(19,angle*(1+.05*(i%3))));
        if(card==arriving&&card!=selectedCard)sway+=6*Math.Exp(-5*elapsed)*Math.Cos(15*elapsed);
        ((SkewTransform)surface.Children[1]).AngleY=sway*.42;
        ((RotateTransform)surface.Children[2]).Angle=sway;
        var scale=(ScaleTransform)surface.Children[0];scale.ScaleX=scale.ScaleY*Math.Cos(sway*.018);
      }
    }
  }
}
