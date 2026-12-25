// Atelio가 유니티를 화면 없이 켜서 부르는 빌드. 개발용 윈도우 게임을 만든다. 프로젝트 설정은 저장하지 않는다.
using System;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Atelio
{
    public static class Build
    {
        static string Argument(string name)
        {
            string[] all = Environment.GetCommandLineArgs();
            int at = Array.IndexOf(all, name);
            return at >= 0 && at + 1 < all.Length ? all[at + 1] : throw new ArgumentException($"{name}이 없음");
        }

        public static void Player()
        {
            string[] scenes = EditorBuildSettings.scenes.Where(scene => scene.enabled).Select(scene => scene.path).ToArray();
            if (scenes.Length == 0) scenes = AssetDatabase.FindAssets("t:Scene", new[] { "Assets" }).Select(AssetDatabase.GUIDToAssetPath).OrderBy(path => path).ToArray();
            if (scenes.Length == 0) { Debug.Log("ATELIO-PROBLEM 씬이 하나도 없어요. 유니티에서 씬을 만들어 저장해 주세요"); EditorApplication.Exit(2); return; }
            var target = UnityEditor.Build.NamedBuildTarget.Standalone;
            ScriptingImplementation before = PlayerSettings.GetScriptingBackend(target);
            bool resizable = PlayerSettings.resizableWindow;
            try
            {
                // IL2CPP는 오래 걸리고 따로 깔아야 할 수 있다. 해 보는 빌드는 늘 Mono로 한다.
                PlayerSettings.SetScriptingBackend(target, ScriptingImplementation.Mono2x);
                PlayerSettings.resizableWindow = true;
                BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
                {
                    scenes = scenes, locationPathName = Argument("-atelioOut"), target = BuildTarget.StandaloneWindows64, targetGroup = BuildTargetGroup.Standalone, options = BuildOptions.Development,
                });
                foreach (BuildStep step in report.steps) foreach (BuildStepMessage message in step.messages) if (message.type == LogType.Error || message.type == LogType.Exception) Debug.Log($"ATELIO-ERROR {message.content}");
                Debug.Log($"ATELIO-RESULT {report.summary.result}");
                EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
            }
            finally
            {
                PlayerSettings.SetScriptingBackend(target, before);
                PlayerSettings.resizableWindow = resizable;
            }
        }
    }
}
