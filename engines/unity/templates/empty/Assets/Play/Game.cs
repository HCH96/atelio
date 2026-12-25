// 게임의 시작. 규칙을 돌리고 그 상태를 화면에 보여 준다. 씬에는 아무것도 놓지 않는다.
using UnityEngine;

public class Game : MonoBehaviour
{
    readonly GameRules rules = new GameRules();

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
        var eye = new GameObject("Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        eye.orthographic = true;
        eye.clearFlags = CameraClearFlags.SolidColor;
        eye.backgroundColor = new Color32(0x20, 0x2c, 0x2a, 255);
    }

    void Update() => rules.Step(Time.deltaTime);

    void OnGUI() => GUI.Label(new Rect(0, Screen.height / 2 - 20, Screen.width, 60), "여기서 시작해요", new GUIStyle(GUI.skin.label) { alignment = TextAnchor.MiddleCenter, fontSize = 26 });
}
