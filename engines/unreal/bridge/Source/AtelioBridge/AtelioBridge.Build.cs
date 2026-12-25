using UnrealBuildTool;

public class AtelioBridge : ModuleRules
{
	public AtelioBridge(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PrivateDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore", "Slate", "SlateCore", "ApplicationCore", "HTTPServer", "ImageWrapper", "Json" });
		PublicSystemLibraries.Add("user32.lib");
	}
}
