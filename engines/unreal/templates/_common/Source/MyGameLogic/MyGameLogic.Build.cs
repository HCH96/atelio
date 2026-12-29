using UnrealBuildTool;

// 게임 규칙만 담는다. 화면 분리를 쓰면 엔진과 UI 모듈이 여기에 없다.
public class MyGameLogic : ModuleRules
{
	public MyGameLogic(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PrivatePCHHeaderFile = "MyGameLogic.h";
		PublicIncludePaths.Add(ModuleDirectory);
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject" });
	}
}
