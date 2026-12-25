// Atelio가 켠 게임 안에서 도는 작은 다리. 멈추고, 찍고, 방금 전 4초를 담고, 키를 대신 누르고, 숫자를 바꾼다.
// 개발용 빌드에만 들어가고, -atelioPort와 -atelioKey를 주고 켰을 때만 일한다. 이 컴퓨터에서 온, 열쇠가 맞는 부탁만 듣는다.
// 주소와 답의 모양은 engines/unreal/bridge와 같다.
using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using UnityEngine;
using UnityEngine.SceneManagement;
#if ATELIO_INPUTSYSTEM
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
#endif

namespace Atelio
{
    sealed class Bridge : MonoBehaviour
    {
        struct Frame { public long At; public byte[] Picture; }

        readonly ConcurrentQueue<HttpListenerContext> asked = new ConcurrentQueue<HttpListenerContext>();
        readonly List<string> errors = new List<string>();
        readonly List<Frame> frames = new List<Frame>();
        readonly Dictionary<string, double> tuned = new Dictionary<string, double>();
        HttpListener listener;
        string key;
        bool frozen, filming, steady, begun, seated, shown = true, wasPaused;
        float scale = 1f;
        int marks;
        float filmedAt;
        bool markDown;
        double stepLeft;
        HttpListenerContext stepAsked;
        IntPtr window;

        static string Argument(string name)
        {
            string[] all = Environment.GetCommandLineArgs();
            int at = Array.IndexOf(all, name);
            return at >= 0 && at + 1 < all.Length ? all[at + 1] : null;
        }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Begin()
        {
            string port = Argument("-atelioPort"), key = Argument("-atelioKey");
            if (port == null || string.IsNullOrEmpty(key)) return;
            var holder = new GameObject("Atelio") { hideFlags = HideFlags.HideAndDontSave };
            DontDestroyOnLoad(holder);
            holder.AddComponent<Bridge>().Listen(port, key);
        }

        void Listen(string port, string secret)
        {
            key = secret;
            steady = Array.IndexOf(Environment.GetCommandLineArgs(), "-atelioSteady") >= 0;
            Application.runInBackground = true;
            Application.logMessageReceived += Hear;
            if (steady) { Time.captureDeltaTime = 1f / 60f; UnityEngine.Random.InitState(1); }
            listener = new HttpListener();
            listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            listener.Start();
            new Thread(() =>
            {
                while (listener.IsListening)
                {
                    try { asked.Enqueue(listener.GetContext()); }
                    catch (Exception) { return; }
                }
            }) { IsBackground = true }.Start();
            StartCoroutine(Work());
        }

        void OnDestroy()
        {
            Application.logMessageReceived -= Hear;
            listener?.Close();
        }

        void Hear(string text, string trace, LogType type)
        {
            if (type != LogType.Error && type != LogType.Exception && type != LogType.Assert) return;
            string line = trace == null ? text : $"{text} {trace.Split('\n')[0]}";
            errors.Add(line.Length > 300 ? line.Substring(0, 300) : line);
            if (errors.Count > 8) errors.RemoveAt(0);
        }

        /** 그림은 한 프레임을 다 그린 뒤에만 찍을 수 있다. 그래서 부탁도 그때 듣는다. */
        IEnumerator Work()
        {
            var end = new WaitForEndOfFrame();
            for (;;)
            {
                yield return end;
                if (window == IntPtr.Zero)
                {
                    window = Win.Mine();
                    // 앱이 자리를 잡아 주거나 다 찍을 때까지 화면 밖에 둔다. 창이 번쩍이지 않게 한다.
                    if (window != IntPtr.Zero && Array.IndexOf(Environment.GetCommandLineArgs(), "-atelioAway") >= 0) Win.Away(window);
                }
                // 확인할 때는 켜지자마자 멈춰 둔다. 그래야 켜지는 데 걸린 시간과 상관없이 늘 처음부터 센다.
                if (steady && !begun) { begun = true; Stop(); }
                Mark();
                Stepping();
                Film();
                while (asked.TryDequeue(out HttpListenerContext one))
                {
                    try { Answer(one); }
                    catch (Exception error) { Reply(one, 500, "text/plain", Encoding.UTF8.GetBytes(error.Message)); }
                }
            }
        }

        // ---- 멈추기 ----

        void Stop()
        {
            if (frozen) return;
            scale = Time.timeScale;
            wasPaused = AudioListener.pause;
            Time.timeScale = 0f;
            AudioListener.pause = true;
            frozen = true;
        }
        void Go()
        {
            if (!frozen) return;
            Time.timeScale = scale;
            AudioListener.pause = wasPaused;
            frozen = false;
            while (waiting.Count > 0) waiting.Dequeue()();
        }
        /** 게임을 이만큼만 흘린 뒤 다시 멈춘다. */
        void Stepping()
        {
            if (stepAsked == null) return;
            stepLeft -= Time.unscaledDeltaTime > 0f && !steady ? Time.unscaledDeltaTime : 1.0 / 60.0;
            if (stepLeft > 1e-6) return;
            Stop();
            HttpListenerContext one = stepAsked;
            stepAsked = null;
            Tell(one, State());
        }
        /** 게임 안에서 F2를 누르면 그 자리에서 멈춘다. 입력 방식이 무엇이든 되도록 윈도우에 직접 묻는다. */
        void Mark()
        {
            bool down = Win.IsDown(0x71) && Win.GetForegroundWindow() == window;
            if (down && !markDown) { Stop(); marks += 1; }
            markDown = down;
        }

        // ---- 찍기 ----

        static byte[] Take(bool quick)
        {
            Texture2D picture = ScreenCapture.CaptureScreenshotAsTexture();
            try { return quick ? picture.EncodeToJPG(90) : picture.EncodeToPNG(); }
            finally { Destroy(picture); }
        }
        void Film()
        {
            if (!filming || frozen || !shown || Time.realtimeSinceStartup - filmedAt < 0.25f) return;
            filmedAt = Time.realtimeSinceStartup;
            frames.Add(new Frame { At = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Picture = Take(true) });
            if (frames.Count > 16) frames.RemoveAt(0);
        }

        // ---- 대신 누르기 ----

        readonly Queue<Action> waiting = new Queue<Action>();
        /** 멈춘 동안 누른 것은 한 프레임만 보이는 "방금 눌렀다"가 헛되이 지나간다. 그래서 다시 흐를 때 누른다. */
        void Later(Action act) { if (frozen) waiting.Enqueue(act); else act(); }
        void Press(string name, bool down)
        {
#if ATELIO_INPUTSYSTEM
            if (Keyboard.current != null && Enum.TryParse(name == "SpaceBar" ? "Space" : name.EndsWith("Arrow") || !IsArrow(name) ? name : name + "Arrow", true, out Key pressed))
            {
                if (down) held.Add(pressed); else held.Remove(pressed);
                InputSystem.QueueStateEvent(Keyboard.current, new KeyboardState(held.ToArray()));
            }
#endif
            int code = Win.CodeOf(name);
            if (code != 0) Win.Press(window, code, down);
        }
#if ATELIO_INPUTSYSTEM
        readonly HashSet<Key> held = new HashSet<Key>();
        static bool IsArrow(string name) => name == "Left" || name == "Right" || name == "Up" || name == "Down";
#endif
        void Point(float x, float y, string kind)
        {
            int left = Mathf.RoundToInt(x * Screen.width), top = Mathf.RoundToInt(y * Screen.height);
#if ATELIO_INPUTSYSTEM
            if (Mouse.current != null)
            {
                var state = new MouseState { position = new Vector2(left, Screen.height - top) };
                InputSystem.QueueStateEvent(Mouse.current, kind == "down" ? state.WithButton(MouseButton.Left) : state);
            }
#endif
            Win.Point(window, left, top, kind);
        }

        // ---- 무엇이 보이는지 ----

        /** 그 자리에 보이는 것의 이름. 가까운 것부터 셋까지 */
        static List<string> Look(float x, float y)
        {
            Camera eye = Camera.main != null ? Camera.main : Versions.All<Camera>().FirstOrDefault();
            if (eye == null) return new List<string>();
            Ray ray = eye.ViewportPointToRay(new Vector3(x, 1f - y));
            var found = new List<KeyValuePair<float, string>>();
            foreach (Renderer one in Versions.All<Renderer>())
            {
                if (!one.isVisible) continue;
                Bounds box = one.bounds;
                box.Expand(0.01f);
                if (!box.IntersectRay(ray, out float far)) continue;
                string parts = string.Join(", ", one.GetComponentsInParent<MonoBehaviour>().Where(part => part != null).Select(part => part.GetType().Name).Distinct().Take(4));
                found.Add(new KeyValuePair<float, string>(far - (one.sortingOrder + SortingLayer.GetLayerValueFromID(one.sortingLayerID) * 1000) * 0.0001f, $"{Path(one.transform)}{(parts == "" ? "" : $" ({parts})")} 위치 {one.transform.position}"));
            }
            return found.OrderBy(one => one.Key).Take(3).Select(one => one.Value).ToList();
        }
        static string Path(Transform one) => one.parent == null ? one.name : $"{Path(one.parent)}/{one.name}";

        // ---- 숫자 맞추기 ----

        static readonly Dictionary<Assembly, bool> mine = new Dictionary<Assembly, bool>();
        /** 이 게임의 코드인지. 유니티와 닷넷의 것은 건드리지 않는다. */
        static bool IsMine(Type type)
        {
            if (mine.TryGetValue(type.Assembly, out bool known)) return known;
            string name = type.Assembly.GetName().Name;
            bool own = type.Assembly != typeof(Bridge).Assembly && !new[] { "Unity", "UnityEngine", "UnityEditor", "System", "mscorlib", "netstandard", "Mono", "nunit" }.Any(part => name == part || name.StartsWith(part + "."));
            return mine[type.Assembly] = own;
        }
        static bool IsNumber(Type type) => type == typeof(float) || type == typeof(double) || type == typeof(int);
        static bool Same(double one, double other) => Math.Abs(one - other) <= Math.Max(1.0, Math.Abs(other)) * 1e-5;

        /** 이름이 같고 지금 값도 같은 숫자를 새 값으로 바꾼다. 바꾼 개수를 돌려준다. */
        int Tune(string name, double now, double value)
        {
            string id = $"{name}|{now.ToString("R", CultureInfo.InvariantCulture)}";
            double last = tuned.TryGetValue(id, out double old) ? old : now;
            int count = 0;
            var seen = new HashSet<object>(ByReference.Same);
            object Change(FieldInfo field, object held)
            {
                double at = Convert.ToDouble(held);
                if (field.Name != name || (!Same(at, last) && !Same(at, now))) return held;
                count += 1;
                return field.FieldType == typeof(float) ? (float)value : field.FieldType == typeof(double) ? value : (object)(int)Math.Round(value);
            }
            object Walk(object thing, Type type, int depth)
            {
                if (thing == null || depth > 4 || (!type.IsValueType && !seen.Add(thing))) return thing;
                for (Type one = type; one != null && IsMine(one); one = one.BaseType)
                {
                    foreach (FieldInfo field in one.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
                    {
                        object inside = field.GetValue(thing);
                        if (IsNumber(field.FieldType)) { object next = Change(field, inside); if (!Equals(next, inside)) field.SetValue(thing, next); }
                        else if (inside != null && !(inside is UnityEngine.Object) && IsMine(field.FieldType) && !field.FieldType.IsEnum && !typeof(Delegate).IsAssignableFrom(field.FieldType))
                        {
                            object next = Walk(inside, inside.GetType(), depth + 1);
                            if (field.FieldType.IsValueType) field.SetValue(thing, next);
                        }
                    }
                }
                return thing;
            }
            foreach (MonoBehaviour one in Resources.FindObjectsOfTypeAll<MonoBehaviour>()) if (one != null && IsMine(one.GetType())) Walk(one, one.GetType(), 0);
            foreach (ScriptableObject one in Resources.FindObjectsOfTypeAll<ScriptableObject>()) if (one != null && IsMine(one.GetType())) Walk(one, one.GetType(), 0);
            foreach (Assembly assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                if (assembly.IsDynamic) continue;
                Type[] types;
                try { types = assembly.GetTypes(); } catch (ReflectionTypeLoadException) { continue; }
                if (types.Length == 0 || !IsMine(types[0])) continue;
                foreach (Type type in types)
                {
                    if (type.ContainsGenericParameters) continue;
                    foreach (FieldInfo field in type.GetFields(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
                    {
                        if (field.IsLiteral || field.IsInitOnly) continue;
                        object inside = field.GetValue(null);
                        if (IsNumber(field.FieldType)) { object next = Change(field, inside); if (!Equals(next, inside)) field.SetValue(null, next); }
                        else if (inside != null && !(inside is UnityEngine.Object) && IsMine(field.FieldType) && !field.FieldType.IsEnum && !typeof(Delegate).IsAssignableFrom(field.FieldType))
                        {
                            object next = Walk(inside, inside.GetType(), 1);
                            if (field.FieldType.IsValueType) field.SetValue(null, next);
                        }
                    }
                }
            }
            tuned[id] = value;
            return count;
        }
        sealed class ByReference : IEqualityComparer<object>
        {
            public static readonly ByReference Same = new ByReference();
            bool IEqualityComparer<object>.Equals(object one, object other) => ReferenceEquals(one, other);
            int IEqualityComparer<object>.GetHashCode(object one) => System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(one);
        }

        // ---- 주고받기 ----

        static string Text(string value)
        {
            var made = new StringBuilder("\"");
            foreach (char letter in value ?? "")
            {
                if (letter == '"' || letter == '\\') made.Append('\\').Append(letter);
                else if (letter < ' ') made.Append("\\u").Append(((int)letter).ToString("x4"));
                else made.Append(letter);
            }
            return made.Append('"').ToString();
        }
        static string Yes(bool value) => value ? "true" : "false";
        string State() => $"{{\"ready\":{Yes(Time.frameCount > 1)},\"frozen\":{Yes(frozen)},\"marks\":{marks},\"map\":{Text(SceneManager.GetActiveScene().name)},\"focused\":{Yes(Win.GetForegroundWindow() == window)},\"w\":{Screen.width},\"h\":{Screen.height},\"errors\":[{string.Join(",", errors.Select(Text))}]}}";

        static void Reply(HttpListenerContext one, int status, string type, byte[] body)
        {
            // 큰 그림을 보내는 동안 게임이 멈칫하지 않게 다른 스레드에서 보낸다.
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    one.Response.StatusCode = status;
                    one.Response.ContentType = type;
                    one.Response.ContentLength64 = body.Length;
                    one.Response.OutputStream.Write(body, 0, body.Length);
                    one.Response.Close();
                }
                catch (Exception) { /* 부탁한 쪽이 먼저 끊었다. */ }
            });
        }
        static void Tell(HttpListenerContext one, string json) => Reply(one, 200, "application/json", Encoding.UTF8.GetBytes(json));

        void Answer(HttpListenerContext one)
        {
            var query = new Dictionary<string, string>();
            foreach (string part in one.Request.Url.Query.TrimStart('?').Split('&'))
            {
                int at = part.IndexOf('=');
                if (at > 0) query[Uri.UnescapeDataString(part.Substring(0, at))] = Uri.UnescapeDataString(part.Substring(at + 1).Replace('+', ' '));
            }
            string Ask(string name) => query.TryGetValue(name, out string value) ? value : "";
            double Number(string name) => double.TryParse(Ask(name), NumberStyles.Float, CultureInfo.InvariantCulture, out double value) ? value : 0.0;
            if (Ask("key") != key) { Reply(one, 401, "text/plain", Array.Empty<byte>()); return; }
            switch (one.Request.Url.AbsolutePath)
            {
                case "/state": break;
                case "/freeze": Stop(); break;
                case "/thaw": Go(); frames.Clear(); Show(true); Win.Front(window); break;
                case "/hide": Show(false); break;
                case "/show": Show(true); break;
                case "/focus": Win.Front(window); break;
                case "/seat": Win.Seat(window, ref seated, (int)Number("x"), (int)Number("y"), (int)Number("w"), (int)Number("h"), new IntPtr(long.TryParse(Ask("owner"), out long owner) ? owner : 0)); break;
                case "/film": filming = Ask("on") == "1"; break;
                case "/key": if (Ask("name") == "F2") { if (Ask("down") == "1") { Stop(); marks += 1; } } else { string name = Ask("name"); bool down = Ask("down") == "1"; Later(() => Press(name, down)); } break;
                case "/point": { float x = (float)Number("x"), y = (float)Number("y"); string kind = Ask("kind"); Later(() => Point(x, y, kind)); break; }
                case "/restart": Go(); SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex < 0 ? 0 : SceneManager.GetActiveScene().buildIndex); break;
                case "/quit": Tell(one, State()); Application.Quit(); return;
                case "/step": stepAsked = one; stepLeft = Number("ms") / 1000.0; Go(); return;
                case "/tune": Tell(one, $"{{\"found\":{Tune(Ask("name"), Number("now"), Number("value"))}}}"); return;
                case "/look": Tell(one, $"{{\"elements\":[{string.Join(",", Look((float)Number("x"), (float)Number("y")).Select(Text))}]}}"); return;
                case "/shot": { bool quick = Ask("quick") == "1"; Reply(one, 200, quick ? "image/jpeg" : "image/png", Take(quick)); return; }
                case "/frames": Tell(one, $"{{\"frames\":[{string.Join(",", frames.Select(item => $"{{\"at\":{item.At},\"image\":\"{Convert.ToBase64String(item.Picture)}\"}}"))}]}}"); return;
                default: Reply(one, 404, "text/plain", Array.Empty<byte>()); return;
            }
            Tell(one, State());
        }
        void Show(bool show)
        {
            if (shown != show) Win.ShowWindow(window, show ? 4 : 0);
            shown = show;
        }
    }

    /** 게임 창을 앱의 자리에 붙이고, 키를 대신 누르는 윈도우의 기능 */
    static class Win
    {
        delegate bool Each(IntPtr window, IntPtr more);
        [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread, Each each, IntPtr more);
        [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int most);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr window);
        [DllImport("user32.dll")] static extern bool AttachThreadInput(uint one, uint other, bool attach);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int code);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint how);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr Get(IntPtr window, int what);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr Set(IntPtr window, int what, IntPtr value);
        [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr one, IntPtr other);
        [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint how);

        public static bool IsDown(int code) => (GetAsyncKeyState(code) & 0x8000) != 0;

        public static IntPtr Mine()
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows((window, _) =>
            {
                GetWindowThreadProcessId(window, out uint process);
                if (process != GetCurrentProcessId()) return true;
                var name = new StringBuilder(64);
                GetClassNameW(window, name, 64);
                if (name.ToString() != "UnityWndClass") return true;
                found = window;
                return false;
            }, IntPtr.Zero);
            return found;
        }
        public static void Front(IntPtr window)
        {
            uint other = GetWindowThreadProcessId(GetForegroundWindow(), out _), mine = GetCurrentThreadId();
            if (other != mine) AttachThreadInput(other, mine, true);
            SetForegroundWindow(window);
            SetFocus(window);
            if (other != mine) AttachThreadInput(other, mine, false);
        }
        public static void Seat(IntPtr window, ref bool seated, int x, int y, int w, int h, IntPtr owner)
        {
            if (!seated)
            {
                Set(window, -16, new IntPtr((Get(window, -16).ToInt64() & ~0x00CF0000L) | 0x80000000L)); // 테두리를 없앤다.
                Set(window, -20, new IntPtr((Get(window, -20).ToInt64() & ~0x00040000L) | 0x00000080L)); // 작업 표시줄에 따로 뜨지 않는다.
                Set(window, -8, owner); // 앱 창을 주인으로 삼아 늘 그 위에 있고, 함께 내려간다.
                seated = true;
            }
            SetWindowPos(window, IntPtr.Zero, x, y, w, h, 0x0004 | 0x0010 | 0x0020);
        }
        public static void Away(IntPtr window) => SetWindowPos(window, IntPtr.Zero, -20000, 0, 0, 0, 0x0001 | 0x0004 | 0x0010);
        public static int CodeOf(string name)
        {
            switch (name)
            {
                case "Left": case "LeftArrow": return 0x25;
                case "Up": case "UpArrow": return 0x26;
                case "Right": case "RightArrow": return 0x27;
                case "Down": case "DownArrow": return 0x28;
                case "Space": case "SpaceBar": return 0x20;
                case "Enter": case "Return": return 0x0D;
                case "Escape": return 0x1B;
                case "Tab": return 0x09;
                case "LeftShift": return 0x10;
                case "LeftControl": case "LeftCtrl": return 0x11;
                default: return name.Length == 1 && char.IsLetterOrDigit(name[0]) ? char.ToUpperInvariant(name[0]) : 0;
            }
        }
        public static void Press(IntPtr window, int code, bool down)
        {
            long more = 1L | ((long)MapVirtualKeyW((uint)code, 0) << 16) | (code >= 0x25 && code <= 0x28 ? 1L << 24 : 0L) | (down ? 0L : 0xC0000000L);
            PostMessageW(window, down ? 0x0100u : 0x0101u, new IntPtr(code), new IntPtr(more));
        }
        public static void Point(IntPtr window, int x, int y, string kind)
        {
            uint message = kind == "down" ? 0x0201u : kind == "up" ? 0x0202u : 0x0200u;
            PostMessageW(window, message, new IntPtr(kind == "down" ? 1 : 0), new IntPtr((y << 16) | (x & 0xFFFF)));
        }
    }
}
