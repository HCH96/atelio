using UnrealBuildTool;

public class AtelioHostEditorTarget : TargetRules
{
	public AtelioHostEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("AtelioHost");
	}
}
