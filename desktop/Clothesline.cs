using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using System.Windows.Threading;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;
using IOPath = System.IO.Path;
using ShapePath = System.Windows.Shapes.Path;

namespace Clothesline {
  public class Todo {
    public string id { get; set; } public string title { get; set; } public string note { get; set; }
    public string category { get; set; } public string color { get; set; } 
    public double dueAt { get; set; } public double createdAt { get; set; } public double? completedAt { get; set; }
    public string deadlineMode { get; set; }
    public bool allDay { get; set; }
    public double? durationMinutes { get; set; }
    public string priority { get; set; }
    public double? remindBeforeMinutes { get; set; }
    public bool demo { get; set; }
    public string companionId {get;set;} public double? cancelledAt {get;set;} public double snoozedUntil {get;set;}
    public double lastReminderAt {get;set;} public string lastReminderPhase {get;set;} public double nextReminderAt {get;set;} public double cooldownUntil {get;set;}
  }
  public class Settings {
    public int urgentMinutes { get; set; } public bool quiet { get; set; } public bool reducedMotion { get; set; }
    public double quietUntil {get;set;}
    public Settings() { urgentMinutes = 5; }
  }
  public class State {
    public int version { get; set; } public List<Todo> tasks { get; set; } public Settings settings { get; set; }
    public string currentTaskId {get;set;}
    public string recentCategory {get;set;}
    public State() { version = 2; tasks = new List<Todo>(); settings = new Settings(); }
  }
  public static partial class Rules {
    public static double? TestTime;
    public static double Now() { if(TestTime.HasValue)return TestTime.Value;return (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds; }
    public static DateTime Local(double ms) { return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(ms).ToLocalTime(); }
    public static readonly string[] Colors = { "sage", "lavender", "peach", "blue", "butter", "ivory" };
    public static readonly string[] Categories = { "工作", "生活", "灵感", "健康" };
    static readonly Dictionary<string,string> PriorityColors = new Dictionary<string,string> {
      {"urgent","peach"}, {"important","butter"}, {"normal","blue"}, {"low","sage"}
    };
    public static void ValidateTask(Todo t) {
      if (t == null || String.IsNullOrWhiteSpace(t.title) || t.title.Length > 60 || t.note == null || t.note.Length > 500)
        throw new Exception("名称请填写 1–60 字，备注最多 500 字。");
      if (!Colors.Contains(t.color) || !Categories.Contains(t.category)) throw new Exception("请选择有效的纸色和分类。");
      string color;
      if (t.remindBeforeMinutes.HasValue && (t.remindBeforeMinutes < 0 || t.remindBeforeMinutes > 10080 ||
        t.remindBeforeMinutes.Value != Math.Truncate(t.remindBeforeMinutes.Value)))
        throw new Exception("提前提醒时间须为 0–10080 分钟");
      if ((t.priority != null && (!PriorityColors.TryGetValue(t.priority,out color) || color != t.color))
        || (t.deadlineMode != null && t.deadlineMode != "duration" && t.deadlineMode != "time" && t.deadlineMode != "date")
        || (t.allDay && t.deadlineMode != "duration")
        || (t.durationMinutes.HasValue && (t.allDay || t.deadlineMode != "duration"
          || t.durationMinutes < 1 || Double.IsInfinity(t.durationMinutes.Value) || t.durationMinutes != Math.Floor(t.durationMinutes.Value))))
        throw new Exception("便签的时间模式或重要程度无效。");
      if (Double.IsNaN(t.dueAt) || Double.IsInfinity(t.dueAt) || t.dueAt < 0 || t.dueAt > 253402214400000d) throw new Exception("请选择有效的截止时间。");
    }
    public static void Validate(State s) {
      if (s == null || (s.version != 1 && s.version != 2) || s.tasks == null || s.tasks.Count > 10000 || s.settings == null) throw new Exception("待办文件格式损坏，请先备份原文件。");
      s.version=2;
      var ids = new HashSet<string>();
      foreach (var t in s.tasks) {
        ValidateTask(t);
        foreach(var v in new[]{t.snoozedUntil,t.lastReminderAt,t.nextReminderAt,t.cooldownUntil,t.cancelledAt??0})if(Double.IsNaN(v)||Double.IsInfinity(v)||v<0)throw new Exception("提醒时间损坏");
        if (String.IsNullOrWhiteSpace(t.id) || !ids.Add(t.id) || Double.IsNaN(t.createdAt) || Double.IsInfinity(t.createdAt)
          || (t.completedAt.HasValue && (Double.IsNaN(t.completedAt.Value) || Double.IsInfinity(t.completedAt.Value)))) throw new Exception("待办记录损坏。");
      }
      if(Double.IsNaN(s.settings.quietUntil)||Double.IsInfinity(s.settings.quietUntil)||s.settings.quietUntil<0)throw new Exception("安静期限损坏");
      if (!Categories.Contains(s.recentCategory)) {
        var latest=s.tasks.Where(t=>!t.demo).OrderByDescending(t=>t.createdAt).FirstOrDefault();
        s.recentCategory=latest==null?null:latest.category;
      }
      if (!(new[] { 1, 5, 15, 30, 60 }).Contains(s.settings.urgentMinutes)) throw new Exception("提醒时间不正确。");
    }
    public static int Level(Todo t, Settings s, double now) {
      return t.dueAt <= now ? 3 : t.dueAt-now<=ReminderLead(t,s)*60000 ? 2 : !t.allDay && t.dueAt-now<=3600000 ? 1 : 0;
    }
    public static string MemoTime(Todo task, double now) {
      if (!task.allDay && (task.deadlineMode == null || task.deadlineMode == "duration")) return Countdown(task,now);
      var deadline = Local(task.dueAt - (task.allDay ? 1 : 0));
      var today = Local(now).Date;
      var day = deadline.Date == today ? "今天" : deadline.Date == today.AddDays(1) ? "明天"
        : deadline.ToString(deadline.Year == today.Year ? "M月d日" : "yyyy年M月d日");
      return task.allDay ? day + "全天" : day + deadline.ToString(" HH:mm") + " 截止";
    }
    public static string Countdown(Todo t, double now) {
      var span = TimeSpan.FromMilliseconds(Math.Abs(t.dueAt - now));
      return (t.dueAt <= now ? "已超时 " : "") + (span.TotalHours >= 24 ? ((int)span.TotalDays) + "天 " + span.Hours + "小时" : String.Format("{0:00}:{1:00}:{2:00}", (int)span.TotalHours, span.Minutes, span.Seconds));
    }
    public static State Apply(State state, string json, double now) {
      var serializer = new JavaScriptSerializer();
      var command = serializer.Deserialize<Dictionary<string, object>>(json);
      if (command == null || !command.ContainsKey("type")) throw new Exception("操作无效。");
      var s = serializer.Deserialize<State>(serializer.Serialize(state));
      string type = Convert.ToString(command["type"]);
      string id = command.ContainsKey("id") ? Convert.ToString(command["id"]) : "";
      var task = s.tasks.FirstOrDefault(t => t.id == id);
      if (type == "add" || type == "update") {
        var input = serializer.Deserialize<Todo>(serializer.Serialize(command["input"])); ValidateTask(input);
        bool restart = type == "add" || (command.ContainsKey("restartDeadline") && Convert.ToBoolean(command["restartDeadline"]));
        if (restart && input.allDay)
          input.dueAt = (Local(now).Date.AddDays(1).ToUniversalTime() - new DateTime(1970,1,1)).TotalMilliseconds;
        if (restart && input.durationMinutes.HasValue) input.dueAt = now + input.durationMinutes.Value * 60000;
        if (type == "add") {
          if (String.IsNullOrWhiteSpace(id) || task != null) throw new Exception("待办编号无效。");
          if (input.dueAt <= now) throw new Exception("新待办的截止时间需要晚于现在。");
          input.id = id; input.title = input.title.Trim(); input.createdAt = now; input.completedAt = null; input.demo = false; s.tasks.Add(input);
        } else {
          if (task == null || task.completedAt.HasValue || task.cancelledAt.HasValue) throw new Exception("只能修改还挂着的待办。");
          if (restart || task.dueAt != input.dueAt || task.allDay != input.allDay) {
            if (input.dueAt <= now) throw new Exception("新的截止时间需要晚于现在。");
            task.snoozedUntil = task.lastReminderAt = task.nextReminderAt = task.cooldownUntil = 0;
            task.lastReminderPhase = null;
            if (s.currentTaskId == id) s.currentTaskId = null;
          } else if (task.remindBeforeMinutes != input.remindBeforeMinutes && task.dueAt > now) {
            task.lastReminderAt = task.nextReminderAt = 0;
            task.lastReminderPhase = null;
          }
          task.title = input.title.Trim(); task.note = input.note; task.category = input.category; task.color = input.color; task.dueAt = input.dueAt; task.companionId=input.companionId;
          task.deadlineMode = input.deadlineMode; task.allDay = input.allDay; task.durationMinutes = input.durationMinutes; task.priority = input.priority;
          task.remindBeforeMinutes = input.remindBeforeMinutes;
        }
        s.recentCategory = input.category;
      } else if (type == "complete" || type == "restore" || type == "cancel") {
        if (task == null) throw new Exception("找不到这张便签。");
        if(type=="restore"&&!task.completedAt.HasValue&&!task.cancelledAt.HasValue)return s;
        if(type=="complete"&&task.cancelledAt.HasValue)throw new Exception("请先恢复已取消任务");
        if(type=="complete")task.completedAt=task.completedAt??now;
        if(type=="cancel"){task.cancelledAt=task.cancelledAt??now;task.completedAt=null;}
        if(type=="restore"){
          task.completedAt=null;task.cancelledAt=null;task.snoozedUntil=0;task.cooldownUntil=now+1000;
          if(command.ContainsKey("dueAt")){
            task.dueAt=Convert.ToDouble(command["dueAt"]);task.deadlineMode="date";task.allDay=false;task.durationMinutes=null;
          }
        }
        if(s.currentTaskId==id)s.currentTaskId=null;
      } else if(type=="reminded" || type=="stop" || type=="snooze" || type=="start") {
        if(task==null || task.completedAt.HasValue || task.cancelledAt.HasValue)throw new Exception("这件事已收起");
        double interval=command.ContainsKey("interval")?Convert.ToDouble(command["interval"]):60;
        if(interval<10||interval>3600||Double.IsNaN(interval))throw new Exception("提醒间隔无效");
        if(type=="reminded"){task.lastReminderAt=now;task.lastReminderPhase=Convert.ToString(command["phase"]);task.nextReminderAt=now+interval*1000;}
        else if(type=="stop"){task.cooldownUntil=task.nextReminderAt=now+interval*1000;}
        else {task.snoozedUntil=task.cooldownUntil=now+600000;if(type=="start")s.currentTaskId=id;}
      } else if(type=="unassign") {
        foreach(var t in s.tasks)if(t.companionId==id)t.companionId=null;
      } else if (type == "settings") {
        s.settings = serializer.Deserialize<Settings>(serializer.Serialize(command["input"]));
      } else if (type == "demo") {
        if (s.tasks.Any(t => !t.completedAt.HasValue && !t.cancelledAt.HasValue)) throw new Exception("先完成现有便签，再体验示例。");
        string[] titles = { "完成今天的创作", "记得起来喝水", "把新的灵感记下来", "出门散散步" };
        int[] mins = { 120, 3, 300, 60 }; string[] cats = { "工作", "健康", "灵感", "生活" };
        for (int i = 0; i < 4; i++) s.tasks.Add(new Todo { id = Guid.NewGuid().ToString(), title = titles[i], note = "示例待办 · 做完之后，点击便签标记完成。", category = cats[i], color = Colors[i], dueAt = now + mins[i] * 60000, createdAt = now, demo = true });
      } else throw new Exception("不支持的待办操作。");
      Validate(s); return s;
    }
  }
  public class TaskStore {
    public readonly string FilePath; private State state; private readonly object gate = new object();
    private TaskCompletionSource<bool> changed = new TaskCompletionSource<bool>();
    private readonly string draftPath;
    public TaskStore(string folder) {
      Directory.CreateDirectory(folder); FilePath = IOPath.Combine(folder, "tasks-v2.json");
      draftPath = IOPath.Combine(folder, "note-drafts.json");
      var legacy=IOPath.Combine(folder,"tasks-v1.json");
      if(!File.Exists(FilePath)&&File.Exists(legacy)){var imported=new JavaScriptSerializer().Deserialize<State>(File.ReadAllText(legacy));Rules.Validate(imported);File.Copy(legacy,legacy+".migration-backup",true);AtomicFile.Write(FilePath,new JavaScriptSerializer().Serialize(imported));}
      state = File.Exists(FilePath) ? new JavaScriptSerializer().Deserialize<State>(File.ReadAllText(FilePath, Encoding.UTF8)) : new State();
      foreach(var task in state.tasks ?? new List<Todo>())
        if(task.demo && task.note=="示例待办 · 做完之后，点击衣服收好它。") task.note="示例便签 · 点击查看详情。";
      Rules.Validate(state);
    }
    public State Read() { lock (gate) return new JavaScriptSerializer().Deserialize<State>(new JavaScriptSerializer().Serialize(state)); }
    public string ReadJson() { lock (gate) return new JavaScriptSerializer().Serialize(state); }
    public Task WhenChanged() { lock (gate) return changed.Task; }
    public string NoteDraft(string key, string payload = null) {
      lock (gate) {
        var serializer = new JavaScriptSerializer();
        var entries = File.Exists(draftPath)
          ? serializer.Deserialize<Dictionary<string,object>>(File.ReadAllText(draftPath,Encoding.UTF8))
          : new Dictionary<string,object>();
        object draft;
        if (payload == null) return serializer.Serialize(entries.TryGetValue(key,out draft) ? draft : null);
        var request = serializer.Deserialize<Dictionary<string,object>>(payload);
        key = request["key"] as string;
        if (String.IsNullOrWhiteSpace(key) || key.Length > 1024 ||
          (key != "new" && !key.StartsWith("edit:",StringComparison.Ordinal)))
          throw new Exception("草稿编号无效。");
        draft = request["draft"];
        if (draft == null) entries.Remove(key);
        else {
          if (!entries.ContainsKey(key) && entries.Count >= 100) entries.Remove(entries.Keys.First());
          entries[key] = draft;
        }
        AtomicFile.Write(draftPath,serializer.Serialize(entries));
        return "{}";
      }
    }
    public State Command(string command) {
      lock (gate) {
        var next = Rules.Apply(state, command, Rules.Now());
        string temp = FilePath + ".tmp";
        var bytes = new UTF8Encoding(false).GetBytes(new JavaScriptSerializer().Serialize(next));
        using (var stream = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None)) { stream.Write(bytes, 0, bytes.Length); stream.Flush(true); }
        if (File.Exists(FilePath)) File.Replace(temp, FilePath, FilePath + ".bak", true); else File.Move(temp, FilePath);
        state = next;
        var previous = changed;
        changed = new TaskCompletionSource<bool>();
        ThreadPool.QueueUserWorkItem(_ => previous.TrySetResult(true));
        return Read();
      }
    }
  }
  // Loopback-only host for the exported dashboard; no Node.js or internet is needed at runtime.
  public class LocalHost : IDisposable {
    private TcpListener listener; private volatile bool disposed; private readonly string root;
    private readonly Func<string> read; private readonly Func<string, string> write;
    private readonly TaskStore store;
    public Func<string,string> companion;
    private readonly Action show;
    private readonly string token = Guid.NewGuid().ToString("N");
    public readonly string Origin;
    public LocalHost(string folder, TaskStore taskStore, Func<string, string> writeState, Action showWidget) {
      root = IOPath.GetFullPath(folder); store = taskStore; read = store.ReadJson; write = writeState; show = showWidget;
      listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
      Origin = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port;
      listener.BeginAcceptTcpClient(Accept, null);
    }
    private void Accept(IAsyncResult result) {
      if (disposed) return;
      try {
        var client = listener.EndAcceptTcpClient(result);
        listener.BeginAcceptTcpClient(Accept, null);
        ThreadPool.QueueUserWorkItem(async delegate { await Handle(client); });
      } catch (ObjectDisposedException) {} catch (SocketException) {}
    }
    private void Reply(NetworkStream stream, int status, string type, byte[] body) {
      string head = "HTTP/1.1 " + status + (status == 200 ? " OK" : " Error") + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n";
      byte[] headers = Encoding.ASCII.GetBytes(head); stream.Write(headers, 0, headers.Length); stream.Write(body, 0, body.Length);
    }
    private async Task Watch(NetworkStream stream) {
      var head = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
      var update = Encoding.ASCII.GetBytes("data: changed\n\n");
      var ping = Encoding.ASCII.GetBytes(": keepalive\n\n");
      var change = store.WhenChanged();
      await stream.WriteAsync(head,0,head.Length);
      await stream.WriteAsync(update,0,update.Length);
      while (!disposed) {
        bool updated = await Task.WhenAny(change,Task.Delay(12000)) == change;
        if (updated) change = store.WhenChanged();
        var data = updated ? update : ping;
        await stream.WriteAsync(data,0,data.Length);
      }
    }
    private async Task Handle(TcpClient client) {
      using (client) {
        client.ReceiveTimeout = 5000; client.SendTimeout = 5000;
        try { using (var stream = client.GetStream()) {
          var header = new List<byte>();
          while (header.Count < 16384) {
            int b = stream.ReadByte(); if (b == -1) return; header.Add((byte)b);
            int n = header.Count; if (n >= 4 && header[n - 4] == 13 && header[n - 3] == 10 && header[n - 2] == 13 && header[n - 1] == 10) break;
          }
          if (header.Count >= 16384) return;
          string[] lines = Encoding.ASCII.GetString(header.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None);
          string[] request = lines[0].Split(' '); if (request.Length != 3) return;
          var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
          foreach (string line in lines.Skip(1)) { int i = line.IndexOf(':'); if (i > 0) headers[line.Substring(0, i)] = line.Substring(i + 1).Trim(); }
          string host; if (!headers.TryGetValue("Host", out host) || host != new Uri(Origin).Authority) { Reply(stream, 403, "text/plain", Encoding.UTF8.GetBytes("Forbidden host")); return; }
          string path = Uri.UnescapeDataString(request[1].Split('?')[0]);
          string sentToken, origin;
          bool authenticated = headers.TryGetValue("X-Clothesline-Token", out sentToken) && sentToken == token
            && (!headers.TryGetValue("Origin", out origin) || origin == Origin);
          if (path == "/api/laundry/events" && request[0] == "GET") { await Watch(stream); return; }
          if (path == "/api/laundry" || path == "/api/widget" || path == "/api/companion" || path == "/api/note-drafts") {
            if (request[0] == "GET" && path == "/api/laundry") { Reply(stream, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(read())); return; }
            if (request[0] == "GET" && path == "/api/note-drafts" && authenticated) {
              string query = new Uri(Origin + request[1]).Query;
              string key = query.StartsWith("?key=") ? Uri.UnescapeDataString(query.Substring(5)) : "";
              Reply(stream,200,"application/json; charset=utf-8",Encoding.UTF8.GetBytes(store.NoteDraft(key))); return;
            }
            int length; string rawLength;
            if (!headers.TryGetValue("Content-Length", out rawLength) || !Int32.TryParse(rawLength, out length) || length < 1 || length > (path=="/api/companion"?30000000:65536)) { Reply(stream, 400, "text/plain", new byte[0]); return; }
            byte[] body = new byte[length]; int at = 0;
            while (at < length) { int count = stream.Read(body, at, length - at); if (count == 0) return; at += count; }
            if (request[0] != "POST" || !authenticated) { Reply(stream, 403, "text/plain", Encoding.UTF8.GetBytes("Forbidden request")); return; }
            if (path == "/api/widget") { show(); Reply(stream, 200, "application/json", Encoding.UTF8.GetBytes("{}")); return; }
            try {
              var payload = Encoding.UTF8.GetString(body);
              string response = path == "/api/note-drafts" ? store.NoteDraft(null,payload)
                : (path == "/api/companion" ? companion : write)(payload);
              Reply(stream, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(response));
            }
            catch (Exception ex) { Reply(stream, 400, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new { error = ex.Message }))); }
            return;
          }
          if(path.StartsWith("/assets/",StringComparison.Ordinal)) {
            var name=path.Substring(8);var asset=IOPath.Combine(assetRoot??root,name);
            if(!System.Text.RegularExpressions.Regex.IsMatch(name,@"^[a-f0-9]{64}\.(png|jpg|webp)$")||!File.Exists(asset)){Reply(stream,404,"text/plain",new byte[0]);return;}
            Reply(stream,200,name.EndsWith(".png")?"image/png":name.EndsWith(".jpg")?"image/jpeg":"image/webp",File.ReadAllBytes(asset));return;
          }
          if (request[0] != "GET") { Reply(stream, 405, "text/plain", new byte[0]); return; }
          string file = IOPath.GetFullPath(IOPath.Combine(root, path.TrimStart('/').Replace('/', IOPath.DirectorySeparatorChar)));
          if (path == "/") file = IOPath.Combine(root, "index.html");
          if (path == "/note-editor" || path == "/note-editor/") file = IOPath.Combine(root, "note-editor.html");
          if (!file.StartsWith(root + IOPath.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) { Reply(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("请先运行构建命令生成桌面看板。")); return; }
          string ext = IOPath.GetExtension(file).ToLowerInvariant();
          string mime = ext == ".html" ? "text/html; charset=utf-8" : (ext == ".js" || ext == ".mjs") ? "application/javascript; charset=utf-8" : ext == ".css" ? "text/css; charset=utf-8" : ext == ".svg" ? "image/svg+xml" : ext == ".jpg" ? "image/jpeg" : ext == ".png" ? "image/png" : ext == ".woff2" ? "font/woff2" : ext == ".wav" ? "audio/wav" : ext == ".wasm" ? "application/wasm" : ext == ".json" ? "application/json" : "application/octet-stream";
          var data = File.ReadAllBytes(file);
          if (ext == ".html") data = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(data).Replace("<head>", "<head><meta name=\"clothesline-native\" content=\"" + token + "\">"));
          Reply(stream, 200, mime, data);
        }} catch (IOException) {} catch (SocketException) {} catch (Exception ex) { Debug.WriteLine(ex); }
      }
    }
    public string assetRoot;
    public void Dispose() { disposed = true; listener.Stop(); }
  }
  public class ClothBinding {
    public Todo task; public TextBlock time; public TextBlock badge; public int level = -1;
  }
  public partial class RackWindow : Window {
    private Canvas root = new Canvas(); private RackScene scene; private TaskStore store; private State state;
    private Forms.NotifyIcon tray; private LocalHost host; private readonly List<ClothBinding> bindings = new List<ClothBinding>();
    private DispatcherTimer timer; private bool exiting; private TextBlock status;
    private static readonly Brush Ink = BrushOf("#222730");
    public RackWindow(TaskStore taskStore, bool show) {
      store = taskStore; state = store.Read();
      Title = "晾一晾 · 桌面挂件"; Width = Math.Min(1100, SystemParameters.WorkArea.Width - 50); Height = 330;
      Left = SystemParameters.WorkArea.Left + (SystemParameters.WorkArea.Width - Width) / 2; Top = SystemParameters.WorkArea.Top;
      WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.NoResize; AllowsTransparency = true; Background = Brushes.Transparent; Topmost = true; ShowInTaskbar = false; ShowActivated = false;
      RenderOptions.SetBitmapScalingMode(root,BitmapScalingMode.HighQuality);TextOptions.SetTextFormattingMode(root,TextFormattingMode.Ideal);
      FontFamily = new FontFamily("Segoe UI, Microsoft YaHei"); Content = rigSurface; rigSurface.ClipToBounds = true; rigSurface.Children.Add(root); LoadAppearance();
      PreviewMouseWheel += ZoomRack;
      PreviewMouseMove += MoveRackGrip;
      PreviewMouseLeftButtonUp += EndRackGrip;
      root.LostMouseCapture += delegate(object sender, MouseEventArgs e) {
        if (e.OriginalSource != root || !rackDragging) return;
        rackDragging = false;
        if (rackMoved) SaveAppearance();
      };
      SourceInitialized += delegate { HwndSource.FromHwnd(new WindowInteropHelper(this).Handle).AddHook(HitTestHook); };
      Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e) { if (!exiting) { e.Cancel = true; Dispatcher.BeginInvoke(new Action(StartAutoHide)); } };
      BuildTray();
      host = new LocalHost(IOPath.Combine(AppDomain.CurrentDomain.BaseDirectory, "web"), store, command => Dispatcher.Invoke(delegate { Execute(command); return store.ReadJson(); }), () => Dispatcher.Invoke(ShowRack));
      host.assetRoot=IOPath.Combine(IOPath.GetDirectoryName(store.FilePath),"assets");
      LoadCompanions();
      IsVisibleChanged+=delegate{
        if(IsVisible)return;
        CloseChase();StopDialogue();
        if(activeCueId==null)CloseCompanionPopup();
        if(scene!=null)scene.CancelInteraction();
        foreach(var member in crew)member.CancelInteraction();
      };
      host.companion = payload => Dispatcher.Invoke(()=>CompanionCommand(payload));
      Rebuild();chromeTimer.Tick+=delegate{UpdateChrome();};chromeTimer.Start(); timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) }; timer.Tick += delegate { Tick(); }; timer.Start();
      if (!show || prefs.edgeHidden) {
        prefs.edgeHidden = true;
        Loaded += delegate { edgeWasHot = CursorAtDockEdge(Forms.Cursor.Position); HideRackAtEdge(false); };
      }
    }
    private IntPtr HitTestHook(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled) {
      if((msg==0x7e || msg==0x02e0 || msg==0x1a) && IsLoaded)Dispatcher.BeginInvoke(new Action(KeepHandleVisible));
      if(msg==0x1a&&IsLoaded)Dispatcher.BeginInvoke(new Action(SyncMotionPreference));
      if (msg == 0x84) {
        long pos = lParam.ToInt64(); var screen = new Point((short)(pos & 0xffff), (short)((pos >> 16) & 0xffff));
        if(Mouse.Captured!=null)return IntPtr.Zero;
        Point local = root.PointFromScreen(screen); var hit = root.InputHitTest(local);
        if (hit == null || hit == root) { handled = true; return new IntPtr(-1); }
      }
      return IntPtr.Zero;
    }
    public static SolidColorBrush BrushOf(string hex) { return (SolidColorBrush)new BrushConverter().ConvertFromString(hex); }
    private static TextBlock Text(string value, double size, string color) { return new TextBlock { Text = value, FontSize = size, Foreground = BrushOf(color), TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap }; }
    private static Button Btn(string title, Action click) {
      var b = new Button { Template=ToolbarTemplate,Content=title,Padding=new Thickness(12,7,12,7),Margin=new Thickness(2,3,2,3),Foreground=Ink,Background=BrushOf("#EEF0F5"),BorderBrush=BrushOf("#7296D5"),FontSize=13,Cursor=Cursors.Hand };
      b.Click += delegate { click(); }; return b;
    }
    private static readonly FontFamily MarkerFace = new FontFamily("Segoe Print, STXingkai, KaiTi, Microsoft YaHei");
    internal static ImageBrush Surface(string name) {
      var file = new Uri(IOPath.Combine(AppDomain.CurrentDomain.BaseDirectory,"web","rack-materials",name+".png"));
      return new ImageBrush(new System.Windows.Media.Imaging.BitmapImage(file)){ Stretch=Stretch.Fill };
    }
    private static readonly Dictionary<string,string> PaperCategories = new Dictionary<string,string> {
      {"工作","WORK"},{"生活","LIFE"},{"灵感","IDEAS"},{"健康","HEALTH"}
    };
    private static readonly ControlTemplate ToolbarTemplate = (ControlTemplate)System.Windows.Markup.XamlReader.Parse(@"
      <ControlTemplate xmlns=""http://schemas.microsoft.com/winfx/2006/xaml/presentation"" xmlns:x=""http://schemas.microsoft.com/winfx/2006/xaml"" TargetType=""Button"">
        <Border x:Name=""pill"" CornerRadius=""16"" Background=""{TemplateBinding Background}"" Padding=""{TemplateBinding Padding}"" BorderBrush=""Transparent"" BorderThickness=""1"">
          <ContentPresenter HorizontalAlignment=""Center"" VerticalAlignment=""Center""/>
        </Border>
        <ControlTemplate.Triggers>
          <Trigger Property=""IsMouseOver"" Value=""True""><Setter TargetName=""pill"" Property=""Background"" Value=""#E8E7E3""/><Setter Property=""Foreground"" Value=""#202225""/></Trigger>
          <Trigger Property=""IsPressed"" Value=""True""><Setter TargetName=""pill"" Property=""Background"" Value=""#DAD9D5""/></Trigger>
          <Trigger Property=""IsKeyboardFocused"" Value=""True"">
            <Setter TargetName=""pill"" Property=""BorderBrush"" Value=""{Binding BorderBrush, RelativeSource={RelativeSource TemplatedParent}}""/>
          </Trigger>
        </ControlTemplate.Triggers>
      </ControlTemplate>");
    private static readonly Style ToolbarFocusVisual = (Style)System.Windows.Markup.XamlReader.Parse(@"
      <Style xmlns=""http://schemas.microsoft.com/winfx/2006/xaml/presentation"" TargetType=""Control"">
        <Setter Property=""Template"">
          <Setter.Value>
            <ControlTemplate TargetType=""Control"">
              <Border Width=""12"" Height=""2"" Margin=""0,0,0,3"" HorizontalAlignment=""Center""
                VerticalAlignment=""Bottom"" Background=""#7296D5"" CornerRadius=""1""/>
            </ControlTemplate>
          </Setter.Value>
        </Setter>
      </Style>");
    private static Button ToolbarButton(string title, Action click, bool primary = false) {
      var button = new Button {
        Content = title, Height = 30, MinWidth = 30, Padding = new Thickness(9,0,9,0),
        Margin = new Thickness(1,0,1,0), FontSize = 13, FontWeight = FontWeights.SemiBold,
        Foreground = primary ? Brushes.White : Ink, Background = primary ? BrushOf("#254A9A") : Brushes.Transparent,
        Template = ToolbarTemplate, BorderBrush = Brushes.Transparent, FocusVisualStyle = ToolbarFocusVisual, Cursor = Cursors.Hand
      };
      button.Click += delegate { click(); };
      return button;
    }
    private void Place(UIElement element, double left, double top) { Canvas.SetLeft(element, left); Canvas.SetTop(element, top); root.Children.Add(element); }
    private Border rackToolbar;
    private Border rackPager;
    private Button rackPrevious, rackNext, hideButton;
    readonly DispatcherTimer chromeTimer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(60)};
    bool controlsVisible;
    void UpdateChrome(){
      var cursor=Forms.Cursor.Position;
      bool inside=IsVisible && (new Rect(rackOrigin,rackExtent).Contains(CursorInDesktop(cursor)) || Mouse.Captured!=null);
      SetChrome(inside);
      WatchDockEdge(inside,cursor);
    }
    void SetChrome(bool inside) {
      if(rackToolbar==null || status==null)return;
      if(inside==controlsVisible)return;controlsVisible=inside;
      foreach(var element in new UIElement[]{rackToolbar,status}){
        element.IsHitTestVisible=inside && element==rackToolbar;
        element.BeginAnimation(OpacityProperty,new DoubleAnimation(inside?1:0,TimeSpan.FromMilliseconds(ReducedMotion?0:160)));
      }
    }
    void UpdateHideButton() {
      if(hideButton==null)return;
      hideButton.Content=prefs.edgeHidden?"固定":"隐藏";
      hideButton.ToolTip=prefs.edgeHidden?"关闭离开 3 秒自动隐藏":"移到当前屏幕边缘唤出，离开 3 秒后隐藏";
    }
    void LayoutRack() {
      if(rackToolbar==null || scene==null || status==null)return;
      rackPrevious.Content=IsSide(rackEdge)?"↑":"‹";
      rackNext.Content=IsSide(rackEdge)?"↓":"›";
      rackToolbar.MaxWidth=logicalWidth;
      bool side=IsSide(rackEdge);
      double sceneTop=side?76:0;
      double statusTop=logicalHeight-15;
      double sceneHeight=side?RackScene.SideViewport(statusTop-sceneTop):statusTop+13;
      scene.Configure(rackOnWheels?RackEdge.Bottom:rackEdge,logicalWidth,sceneHeight);
      rackPager.Visibility=scene.HasOverflow?Visibility.Visible:Visibility.Collapsed;
      rackToolbar.Measure(new Size(logicalWidth,double.PositiveInfinity));
      Canvas.SetTop(scene,sceneTop);
      Canvas.SetLeft(rackToolbar,Math.Max(0,(logicalWidth-rackToolbar.DesiredSize.Width)/2));
      status.Width=logicalWidth;Canvas.SetTop(status,statusTop);
    }
    private void Rebuild() {
      string previousCueId=activeCueId, previousPhase=activePhase;
      double previousCueUntil=cueUntil;
      StopActiveCue();if(scene!=null)scene.CancelInteraction();state = store.Read(); root.Children.Clear(); bindings.Clear();
      var active = state.tasks.Where(t => !t.completedAt.HasValue && !t.cancelledAt.HasValue).OrderBy(t => t.dueAt).ToList();
      var tools = new WrapPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
      var grip = Text("晾一晾",13,"#202225");
      grip.FontWeight = FontWeights.SemiBold; grip.VerticalAlignment = VerticalAlignment.Center;
      grip.Padding = new Thickness(12,6,10,4); grip.Cursor = Cursors.SizeAll; grip.ToolTip = "拖到屏幕边缘停靠 · 在工具栏滚动缩放";
      WireRackGrip(grip);
      tools.Children.Add(grip);
      var paging = new StackPanel { Orientation = Orientation.Horizontal };
      rackPrevious = ToolbarButton("‹", () => scene.Slide(-1));
      rackNext = ToolbarButton("›", () => scene.Slide(1));
      rackPrevious.FontSize = rackNext.FontSize = 18;
      rackPrevious.ToolTip = "上一排"; rackNext.ToolTip = "下一排";
      System.Windows.Automation.AutomationProperties.SetName(rackPrevious,"上一排");
      System.Windows.Automation.AutomationProperties.SetName(rackNext,"下一排");
      paging.Children.Add(rackPrevious); paging.Children.Add(rackNext);
      rackPager=new Border { Child = paging, Background = BrushOf("#F0EFEC"), CornerRadius = new CornerRadius(16) };
      tools.Children.Add(rackPager);
      tools.Children.Add(ToolbarButton("看板", OpenBoard));
      if(undoCompletionId!=null)tools.Children.Add(ToolbarButton("撤销完成",()=>SafeExecute(new JavaScriptSerializer().Serialize(new{type="restore",id=undoCompletionId}))));
      tools.Children.Add(ToolbarButton(Rules.Quiet(state,Rules.Now()) ? "恢复提醒" : "安静", ToggleQuiet));
      hideButton=ToolbarButton("隐藏", () => { if(prefs.edgeHidden)ShowRack();else StartAutoHide(); });
      UpdateHideButton();
      tools.Children.Add(hideButton);
      tools.Children.Add(ToolbarButton("＋ 写便签", OpenForm, true));
      var toolbar = new Border { Child = tools, Background = BrushOf("#FDFCF9"), Padding = new Thickness(4),
        BorderBrush = BrushOf("#DCDAD4"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(22) };
      toolbar.Effect = new System.Windows.Media.Effects.DropShadowEffect { Color = Colors.Black, Opacity = .12, BlurRadius = 6, ShadowDepth = 2 };
      rackToolbar=toolbar;toolbar.Opacity=controlsVisible?1:0;toolbar.IsHitTestVisible=controlsVisible;
      Place(toolbar,0,2);Panel.SetZIndex(toolbar,2000);
      double previousOffset=scene==null?0:scene.Offset;
      scene = new RackScene(logicalWidth, active.Count, 0, ReducedMotion, OpenDetail, id => SafeExecute(new JavaScriptSerializer().Serialize(new {type="complete",id=id})));
      Place(scene,0,0);
      scene.DeferLayout=true;
      MountCrew();
      foreach (var task in active) {
        var texture = new Uri(IOPath.Combine(AppDomain.CurrentDomain.BaseDirectory, "web", "memo-pads", task.color + ".png"));
        var paper = new Canvas { Width=150, Height=187.5, Background=new ImageBrush(new System.Windows.Media.Imaging.BitmapImage(texture)) { Stretch=Stretch.Fill } };
        Action<TextBlock,double,double,double> place=(item,x,y,w)=>{item.Width=w;Canvas.SetLeft(item,x);Canvas.SetTop(item,y);paper.Children.Add(item);};
        var label=Text(PaperCategories[task.category],9,"#FFFDF1"); label.FontFamily=MarkerFace; label.FontWeight=FontWeights.Bold; label.TextAlignment=TextAlignment.Center;
        var capsule=new Border{Child=label,Width=46,Height=16,Background=BrushOf("#203D84"),CornerRadius=new CornerRadius(12)};
        Canvas.SetLeft(capsule,7); Canvas.SetTop(capsule,6);paper.Children.Add(capsule);
        var title=Text(task.title,18,"#191F2C");
        title.FontFamily=new FontFamily("Arial Black, Microsoft YaHei UI, Microsoft YaHei");
        title.FontWeight=FontWeights.Bold; title.TextAlignment=TextAlignment.Center;
        title.TextWrapping=TextWrapping.Wrap; title.TextTrimming=TextTrimming.CharacterEllipsis;
        title.Height=44; title.LineHeight=22; title.LineStackingStrategy=LineStackingStrategy.BlockLineHeight;
        place(title,8,31,134);
        if (!String.IsNullOrWhiteSpace(task.note)) {
          var note=Text(task.note,11,"#28385C");
          note.TextWrapping=TextWrapping.Wrap;
          note.TextTrimming=TextTrimming.CharacterEllipsis;
          note.LineHeight=14;
          note.LineStackingStrategy=LineStackingStrategy.BlockLineHeight;
          note.Height=56;
          place(note,9,80,131);
        }
        var badge=Text("",10,"#202122");
        badge.FontFamily=MarkerFace; badge.FontStyle=FontStyles.Italic; badge.Opacity=.56;
        badge.TextAlignment=TextAlignment.Right;
        place(badge,9,142,130);
        var countdown=Text("",10,"#28385C");
        countdown.FontFamily=new FontFamily("Consolas, Microsoft YaHei UI");
        countdown.TextTrimming=TextTrimming.CharacterEllipsis;
        place(countdown,9,159,132);
        scene.Hang(task.id,paper);
        bindings.Add(new ClothBinding { task=task, time=countdown, badge=badge });
      }
      scene.DeferLayout=false;
      status = Text("", 9, "#7A7C80"); status.Opacity=controlsVisible?1:0; status.TextAlignment = TextAlignment.Center; status.IsHitTestVisible = false; Place(status,0,0);
      LayoutRack();
      scene.ScrollTo(previousOffset);
      var previousCue=active.FirstOrDefault(t=>t.id==previousCueId);
      double now=Rules.Now();
      if(previousCue!=null && previousCueUntil>now && previousCue.lastReminderPhase==previousPhase &&
        Rules.Phase(previousCue,state,now)==previousPhase)
        ShowCue(previousCue,previousPhase,now,previousCueUntil);
      Tick();
    }
    private void Tick() {
      double now = Rules.Now();
      SyncMotionPreference();
      foreach (var b in bindings) {
        int level = Rules.Level(b.task, state.settings, now); b.time.Text = Rules.MemoTime(b.task, now);
        b.time.Foreground = BrushOf(level >= 2 ? "#923321" : "#293B64"); b.badge.Text = level == 3 ? "OVERDUE!" : level == 2 ? "DUE SOON" : "NEXT UP";

        b.level = level;
      }
      UpdateCrew(now);
      int completed = state.tasks.Count(t => t.completedAt.HasValue && Rules.Local(t.completedAt.Value).Date == Rules.Local(now).Date);
      status.Text = (Rules.Quiet(state,Rules.Now()) ? "安静模式 · " : "") + bindings.Count + " 张待办  /  今日完成 " + completed + " 张  ·  单击查看 · 拖出投篓 · 工具栏滚轮缩放";
    }

    private void BuildTray() {
      tray = new Forms.NotifyIcon { Icon = Drawing.Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location), Visible = true, Text = "晾一晾 v1.0 · 像素无限工作室出品" };
      var menu = new Forms.ContextMenuStrip();
      menu.Items.Add("显示便签架", null, delegate { Dispatcher.Invoke(ShowRack); });
      menu.Items.Add("隐藏便签架", null, delegate { Dispatcher.Invoke(StartAutoHide); });
      menu.Items.Add("新建便签", null, delegate { Dispatcher.Invoke(OpenForm); });
      menu.Items.Add("打开待办看板", null, delegate { OpenBoard(); });
      menu.Items.Add("今日安静",null,delegate{Dispatcher.Invoke(QuietToday);});
      menu.Items.Add("安静 / 恢复提醒", null, delegate { Dispatcher.Invoke(ToggleQuiet); });
      menu.Items.Add("查看待办保存位置", null, delegate { Process.Start("explorer.exe", IOPath.GetDirectoryName(store.FilePath)); });
      menu.Items.Add(new Forms.ToolStripSeparator());
      menu.Items.Add("退出晾一晾", null, delegate { Dispatcher.Invoke(Exit); });
      tray.ContextMenuStrip = menu; tray.DoubleClick += delegate { Dispatcher.Invoke(ShowRack); };
      tray.BalloonTipClicked += delegate { Dispatcher.Invoke(ShowRack); };
    }
    public void ShowRack() { ShowDockedRack(true); }
    private void ToggleQuiet() { var s = store.Read().settings; s.quiet = !Rules.Quiet(store.Read(),Rules.Now());s.quietUntil=0; SafeExecute(new JavaScriptSerializer().Serialize(new { type = "settings", input = s })); }
    private void OpenBoard() { OpenUrl(host.Origin + "/"); }
    private static void OpenUrl(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch (Exception e) { MessageBox.Show(e.Message, "无法打开看板"); } }
    string undoCompletionId;
    private void Execute(string command) {
      var c=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(command);string type=Convert.ToString(c["type"]),id=c.ContainsKey("id")?Convert.ToString(c["id"]):null;
      var previous=store.Read().tasks.FirstOrDefault(t=>t.id==id);store.Command(command);
      Friend replyMember=null;
      if(type=="complete"){
        undoCompletionId=id;
        if(previous!=null&&!previous.completedAt.HasValue&&friends.enabled){
          replyMember=CueMember();
          if(replyMember!=null&&(activeCueId==null||activeCueId==id))replyUntil=Rules.Now()+5500;
        }
      }
      if(type=="restore"&&id==undoCompletionId)undoCompletionId=null;
      Rebuild();
      if(type=="add" && previous==null)scene.AnimateNewMemo(id);
      if(replyMember!=null){
        string line=Speech(replyMember,"done",previous,Rules.Now());
        int index=crewIds.IndexOf(replyMember.id);
        if(activeMemberId==replyMember.id&&chaseWindow!=null){
          chaseSpeech.Text=line;restoreChaseSpeechAt=Rules.Now()+5500;
        }else if(activeCueId==null||activeMemberId!=replyMember.id){
          if(index<0&&activeCueId==null){
            transientRig=MountMember(replyMember,true);index=crew.Count-1;
          }
          if(index>=0){scene.Reveal(crew[index],170);crew[index].Say(line);}
        }
      }
    }
    private void SafeExecute(string command) { try { Execute(command); } catch (Exception e) { MessageBox.Show(e.Message, "这件小事还没保存"); } }
    private Window Dialog(string title, double width) { return new Window { WindowStyle=WindowStyle.None, AllowsTransparency=true, Title = "晾一晾 · " + title, Width = width, SizeToContent = SizeToContent.Height, MaxHeight = SystemParameters.WorkArea.Height - 40, WindowStartupLocation = WindowStartupLocation.CenterScreen, ResizeMode = ResizeMode.NoResize, Background = Brushes.Transparent, Foreground = Ink, Topmost = true, FontFamily = new FontFamily("Segoe UI, Microsoft YaHei"), Owner = this }; }
    private void OpenDetail(string id) {
      var task = state.tasks.FirstOrDefault(t => t.id == id && !t.completedAt.HasValue && !t.cancelledAt.HasValue);
      if (task != null) OpenNoteWindow("/note-editor?detail=" + Uri.EscapeDataString(id), true);
    }
    private void OpenForm() { OpenNoteWindow("/note-editor"); }
    private const string NoteWindowTitle = "便签编辑 · 晾一晾";
    private void OpenNoteWindow(string path, bool detail = false) {
      string url = host.Origin + path;
      string windowId = Guid.NewGuid().ToString("N").Substring(0, 12);
      string appUrl = url + (path.Contains("?") ? "&" : "?") + "desktopWindow=" + windowId;
      var folders = new[] {
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
      };
      var browsers = new[] {
        @"Microsoft\Edge\Application\msedge.exe",
        @"Google\Chrome\Application\chrome.exe"
      };
      var screen = rackScreen ?? Forms.Screen.FromPoint(Forms.Cursor.Position);
      Rect area = ScreenArea(screen);
      int width = (int)Math.Min(detail ? 432 : 552, area.Width);
      int height = (int)Math.Min(detail ? 620 : 724, area.Height);
      int left = (int)(area.Left + (area.Width - width) / 2);
      int top = (int)(area.Top + (area.Height - height) / 2);
      string flags = " --window-size=" + width + "," + height + " --window-position=" + left + "," + top;
      foreach (var browser in browsers) foreach (var folder in folders.Where(f => !String.IsNullOrEmpty(f))) {
        string exe = IOPath.Combine(folder,browser);
        if (!File.Exists(exe)) continue;
        try {
          using (Process.Start(new ProcessStartInfo(exe,"--app=" + appUrl + flags) { UseShellExecute = false })) {}
          FitNoteWindow(windowId, new Rect(left, top, width, height));
          return;
        } catch (System.ComponentModel.Win32Exception e) { Debug.WriteLine(e); }
      }
      OpenUrl(url);
    }
    // An existing Chromium process can reuse window placement and ignore its launch flags.
    private void FitNoteWindow(string windowId, Rect bounds) {
      var watch = Stopwatch.StartNew();
      var findWindow = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(120) };
      string caption = NoteWindowTitle + " [" + windowId + "]";
      var pixels = DesktopPixels;
      var position = pixels.Transform(bounds.TopLeft);
      var size = pixels.Transform(new Vector(bounds.Width, bounds.Height));
      findWindow.Tick += delegate {
        if (watch.Elapsed > TimeSpan.FromSeconds(10) || exiting) { findWindow.Stop(); return; }
        EnumWindows(delegate(IntPtr handle, IntPtr unused) {
          var title = new StringBuilder(256);
          GetWindowText(handle, title, title.Capacity);
          if (!title.ToString().StartsWith(caption, StringComparison.Ordinal)) return true;
          if (IsZoomed(handle)) ShowWindow(handle, 9);
          if (!SetWindowPos(handle, IntPtr.Zero, (int)position.X, (int)position.Y, (int)size.X, (int)size.Y, 0x14)) return true;
          SetWindowText(handle, NoteWindowTitle);
          findWindow.Stop();
          return false;
        }, IntPtr.Zero);
      };
      findWindow.Start();
    }
    private delegate bool EnumWindowCallback(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder title, int capacity);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool SetWindowText(IntPtr handle, string title);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr handle, int command);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
    public void Exit() { if (exiting) return; exiting = true; StopActiveCue();chromeTimer.Stop(); timer.Stop(); tray.Visible = false; tray.Dispose(); host.Dispose(); Close(); Application.Current.Shutdown(); }
    public string BaseUrl { get { return host.Origin; } }
  }
  public static class Program {
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [STAThread] public static void Main(string[] args) {
      if (args.Contains("--self-test")) { SelfTest.Run(); return; }
      SetProcessDPIAware();
      bool fresh; using (var mutex = new Mutex(true, args.Contains("--smoke-test") ? null : "Local\\Clothesline.Desktop.v2", out fresh)) {
        if (!fresh) { MessageBox.Show("晾一晾已经在运行。请双击系统托盘里的图标显示便签架。", "晾一晾"); return; }
        try {
          string folder = Environment.GetEnvironmentVariable("CLOTHESLINE_DATA_DIR");
          if (String.IsNullOrWhiteSpace(folder)) folder = IOPath.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Clothesline");
          var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
          app.DispatcherUnhandledException += delegate(object sender, DispatcherUnhandledExceptionEventArgs e) { MessageBox.Show(e.Exception.Message, "晾一晾遇到了一个问题"); e.Handled = true; };
          var window = new RackWindow(new TaskStore(folder), !args.Contains("--hidden"));
          if (args.Contains("--smoke-test")) {
            window.Left = -10000; window.Top = -10000;
            File.WriteAllText(IOPath.Combine(folder, "smoke-url.txt"), window.BaseUrl);
            var capture = new DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
            capture.Tick += delegate {
              capture.Stop();
              var visual = (FrameworkElement)window.Content;
              var bitmap = new System.Windows.Media.Imaging.RenderTargetBitmap((int)window.Width, (int)window.Height, 96, 96, PixelFormats.Pbgra32);
              bitmap.Render(visual);
              var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder(); encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bitmap));
              using (var output = File.Create(IOPath.Combine(folder, "native-preview.png"))) encoder.Save(output);
            }; capture.Start();
            var quit = new DispatcherTimer { Interval = TimeSpan.FromSeconds(240) }; quit.Tick += delegate { quit.Stop(); window.Exit(); }; quit.Start();
          }
          app.Run(window);
        } catch (Exception ex) { MessageBox.Show("无法读取本机待办，原文件保持不变。\n" + ex.Message + "\n请备份 tasks-v2.json 后检查 .bak 文件。", "晾一晾启动失败"); Environment.ExitCode = 1; }
      }
    }
  }
  public static class SelfTest {
    public static void Run() {
      string folder = Environment.GetEnvironmentVariable("CLOTHESLINE_TEST_DIR") ?? IOPath.Combine(IOPath.GetTempPath(), "clothesline-test-" + Guid.NewGuid().ToString("N"));
      Directory.CreateDirectory(folder); string result = "";
      try {
        var s = new State(); double now = Rules.Now(); var serializer = new JavaScriptSerializer();
        var input = new Todo { title = "原生持久化测试", note = "", category = "工作", color = "sage", dueAt = now + 30000 };
        var add = serializer.Serialize(new { type = "add", id = "native-test", input = input });
        var store = new TaskStore(folder); store.Command(add);
        var restored = new TaskStore(folder).Read(); if (restored.tasks.Count != 1 || Rules.Level(restored.tasks[0], restored.settings, now) != 2) throw new Exception("倒计时或重启恢复失败");
        if (Rules.Level(restored.tasks[0], restored.settings, now + 31000) != 3) throw new Exception("超时判定失败");
        store.Command("{\"type\":\"complete\",\"id\":\"native-test\"}"); if (!new TaskStore(folder).Read().tasks[0].completedAt.HasValue) throw new Exception("完成状态没有保存");
        store.Command("{\"type\":\"restore\",\"id\":\"native-test\"}"); if (store.Read().tasks[0].completedAt.HasValue) throw new Exception("重新挂起失败");
        bool rejected = false; try { Rules.Apply(s, "{\"type\":\"delete\",\"id\":\"native-test\"}", now); } catch { rejected = true; } if (!rejected) throw new Exception("未完成任务可被非法移除");
        input.dueAt = now - 1000; rejected = false; try { Rules.Apply(s, serializer.Serialize(new { type = "add", id = "past", input = input }), now); } catch { rejected = true; } if (!rejected) throw new Exception("允许新建过去的截止时间");
        if (!File.Exists(store.FilePath + ".bak")) throw new Exception("原子备份缺失");
        result = "PASS: add, urgency, overdue, restart persistence, complete, restore, reject delete, reject past deadline, atomic backup";
      } catch (Exception ex) { result = "FAIL: " + ex; Environment.ExitCode = 1; }
      File.WriteAllText(IOPath.Combine(folder, "self-test-result.txt"), result, Encoding.UTF8);
    }
  }
}
