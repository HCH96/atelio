// 게임의 시작. 규칙을 한 걸음씩 돌리고, 그 상태를 화면에 보여 준다. 씬에는 아무것도 놓지 않는다.
using System.Collections.Generic;
using UnityEngine;

public class Game : MonoBehaviour
{
    const float StepLength = 1f / 120f;
    static readonly Color Sky = new Color32(0x9f, 0xcb, 0xdf, 255), Hill = new Color32(0x7f, 0xb3, 0xb5, 255), Ground = new Color32(0x6b, 0x4a, 0x35, 255), Grass = new Color32(0x4f, 0x9a, 0x3f, 255), Red = new Color32(0xd9, 0x3a, 0x2b, 255), Gold = new Color32(0xf2, 0xb4, 0x1c, 255), Steel = new Color32(0x6d, 0x76, 0x80, 255);

    [SerializeField] RunTuning tuning = new RunTuning();
    readonly List<KeyValuePair<Spot, GameObject>> coins = new List<KeyValuePair<Spot, GameObject>>();
    RunWorld world;
    Transform pieces;
    Transform hero;
    Camera eye;
    Sprite square, round;
    float leftOver;
    bool jumpPressed;
    GUIStyle words;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    static void Begin()
    {
        SceneBegin();
        UnityEngine.SceneManagement.SceneManager.sceneLoaded += (_, _) => SceneBegin();
    }
    static void SceneBegin()
    {
        if (GameObject.Find("Game") == null) new GameObject("Game").AddComponent<Game>();
    }

    void Start()
    {
        square = Sprite.Create(Texture2D.whiteTexture, new Rect(0, 0, 4, 4), new Vector2(0.5f, 0.5f), 4f);
        round = Circle();
        eye = new GameObject("Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        eye.orthographic = true;
        eye.clearFlags = CameraClearFlags.SolidColor;
        eye.backgroundColor = Sky;
        Build();
        Follow(1f);
    }

    static Sprite Circle()
    {
        const int size = 64;
        var picture = new Texture2D(size, size, TextureFormat.RGBA32, false);
        for (int y = 0; y < size; y++)
            for (int x = 0; x < size; x++)
                picture.SetPixel(x, y, new Color(1f, 1f, 1f, Mathf.Clamp01(size / 2f - Vector2.Distance(new Vector2(x + 0.5f, y + 0.5f), Vector2.one * size / 2f))));
        picture.Apply();
        return Sprite.Create(picture, new Rect(0, 0, size, size), new Vector2(0.5f, 0.5f), size);
    }

    /** 규칙의 자리를 화면의 자리로 */
    static Vector2 At(Spot spot) => new Vector2(spot.x, spot.y);

    GameObject Put(string name, Sprite shape, Vector2 spot, Vector2 size, Color color, int order)
    {
        var piece = new GameObject(name);
        piece.transform.SetParent(pieces, false);
        piece.transform.localPosition = spot;
        piece.transform.localScale = new Vector3(size.x, size.y, 1f);
        var look = piece.AddComponent<SpriteRenderer>();
        look.sprite = shape;
        look.color = color;
        look.sortingOrder = order;
        return piece;
    }

    void Build()
    {
        if (pieces != null) Destroy(pieces.gameObject);
        pieces = new GameObject("World").transform;
        coins.Clear();
        world = new RunWorld(RunLevel.First()) { tuning = tuning };
        RunLevel level = world.level;
        for (int index = 0; index < 9; index++) Put("Hill", round, new Vector2(index * 7f - 2f, -1f), new Vector2(11f, 8f + index % 3 * 3f), Hill, -10);
        for (int row = 0; row < level.rows.Length; row++)
        {
            for (int column = 0; column < level.rows[row].Length; column++)
            {
                if (level.rows[row][column] != '#') continue;
                var spot = new Vector2(column + 0.5f, level.rows.Length - row - 0.5f);
                Put("Ground", square, spot, Vector2.one * 1.01f, Ground, 0);
                if (!level.IsSolid(spot.x, spot.y + 1f)) Put("Grass", square, spot + Vector2.up * 0.4f, new Vector2(1.01f, 0.22f), Grass, 1);
            }
        }
        foreach (Spot spike in level.spikes)
        {
            GameObject piece = Put("Spike", square, At(spike) - Vector2.up * 0.5f, Vector2.one * 0.6f, Steel, -1);
            piece.transform.rotation = Quaternion.Euler(0f, 0f, 45f);
        }
        foreach (Spot coin in level.coins) coins.Add(new KeyValuePair<Spot, GameObject>(coin, Put("Coin", round, At(coin), Vector2.one * 0.5f, Gold, 2)));
        Put("Pole", square, At(level.flag) + Vector2.up * 0.4f, new Vector2(0.1f, 1.8f), Color.white, 1);
        Put("Flag", square, At(level.flag) + new Vector2(0.45f, 1f), new Vector2(0.8f, 0.5f), Red, 1);
        hero = Put("Hero", square, At(world.position), Vector2.one * world.tuning.halfSize * 2f, Red, 3).transform;
    }

    static bool Held(KeyCode one, KeyCode other) => Input.GetKey(one) || Input.GetKey(other);

    void Update()
    {
        if (Time.timeScale == 0f) return;
        if (world.won && Input.GetKeyDown(KeyCode.Return)) Build();
        jumpPressed |= Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.UpArrow);
        var input = new RunInput
        {
            move = (Held(KeyCode.RightArrow, KeyCode.D) ? 1f : 0f) - (Held(KeyCode.LeftArrow, KeyCode.A) ? 1f : 0f),
            jumpHeld = Held(KeyCode.Space, KeyCode.UpArrow),
        };
        // 화면 프레임과 상관없이 늘 같은 길이로 나눠 돌린다. 그래야 컴퓨터가 달라도 느낌이 같다.
        leftOver = Mathf.Min(leftOver + Time.deltaTime, 0.1f);
        for (; leftOver >= StepLength; leftOver -= StepLength)
        {
            input.jumpPressed = jumpPressed;
            jumpPressed = false;
            world.Step(input, StepLength);
        }
        hero.position = At(world.position);
        for (int index = coins.Count - 1; index >= 0; index--)
        {
            if (world.level.coins.Contains(coins[index].Key)) continue;
            Destroy(coins[index].Value);
            coins.RemoveAt(index);
        }
        Follow(1f - Mathf.Exp(-6f * Time.deltaTime));
    }

    void Follow(float share)
    {
        // 창이 좁아져도 양옆이 잘리지 않게 가로 길이를 지킨다.
        eye.orthographicSize = 9f / Mathf.Max(0.5f, eye.aspect);
        var spot = new Vector3(Mathf.Max(8.8f, world.position.x + 1.5f), Mathf.Max(4.2f, world.position.y - 1f), -10f);
        eye.transform.position = share >= 1f ? spot : Vector3.Lerp(eye.transform.position, spot, share);
    }

    void OnGUI()
    {
        if (world == null) return;
        words ??= new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold };
        words.fontSize = Mathf.Max(14, Screen.height / 26);
        words.normal.textColor = new Color32(0x1d, 0x2b, 0x2a, 255);
        words.alignment = TextAnchor.UpperLeft;
        GUI.Label(new Rect(24, 20, 400, 60), $"동전 {world.coins}/{world.coins + world.level.coins.Count}", words);
        words.alignment = TextAnchor.UpperCenter;
        string middle = world.won ? "도착! Enter로 처음부터" : world.position.x < 5f ? "방향키로 걷고 스페이스로 뛰어 깃발까지" : "";
        GUI.Label(new Rect(0, Screen.height * 0.14f, Screen.width, 80), middle, words);
    }
}
