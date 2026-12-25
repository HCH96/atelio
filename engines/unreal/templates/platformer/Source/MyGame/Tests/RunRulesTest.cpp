// 규칙만 시험한다. 화면과 액터는 만들지 않는다.
#include "Logic/RunRules.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS

namespace
{
	constexpr float Frame = 1.f / 60.f;
	void Run(FRunWorld& World, const FRunInput& Input, float Seconds) { for (float Time = 0.f; Time < Seconds; Time += Frame) World.Step(Input, Frame); }
	FRunWorld Flat() { FRunWorld World(FRunLevel::Read({ TEXT("..........."), TEXT("..........."), TEXT("..........."), TEXT("S.........."), TEXT("###########") })); Run(World, {}, 0.3f); return World; }
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRunWalkTest, "Game.RunRules.Walk", EAutomationTestFlags::ApplicationContextMask | EAutomationTestFlags::ProductFilter)
bool FRunWalkTest::RunTest(const FString&)
{
	FRunWorld World = Flat();
	const double From = World.Position.X;
	Run(World, { 1.f, false, false }, 1.f);
	TestTrue(TEXT("F01.R1 1초에 여섯 칸쯤 걷는다"), World.Position.X - From > 500.0 && World.Position.X - From < 640.0);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRunJumpTest, "Game.RunRules.Jump", EAutomationTestFlags::ApplicationContextMask | EAutomationTestFlags::ProductFilter)
bool FRunJumpTest::RunTest(const FString&)
{
	const auto Height = [](float Held)
	{
		FRunWorld World = Flat();
		const double From = World.Position.Y;
		double Top = From;
		for (float Time = 0.f; Time < 0.8f; Time += Frame) { World.Step({ 0.f, Time < Held, Time == 0.f }, Frame); Top = FMath::Max(Top, World.Position.Y); }
		return Top - From;
	};
	TestTrue(TEXT("F01.R2 오래 누르면 더 높이 뛴다"), Height(0.6f) > Height(0.05f) + 60.0);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRunCoinTest, "Game.RunRules.CoinAndFlag", EAutomationTestFlags::ApplicationContextMask | EAutomationTestFlags::ProductFilter)
bool FRunCoinTest::RunTest(const FString&)
{
	FRunWorld World(FRunLevel::Read({ TEXT("S.o..F"), TEXT("######") }));
	Run(World, { 1.f, false, false }, 1.5f);
	TestEqual(TEXT("F02.R1 동전을 모은다"), World.Coins, 1);
	TestTrue(TEXT("F02.R3 깃발에 닿으면 끝난다"), World.bWon);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRunSpikeTest, "Game.RunRules.Spike", EAutomationTestFlags::ApplicationContextMask | EAutomationTestFlags::ProductFilter)
bool FRunSpikeTest::RunTest(const FString&)
{
	FRunWorld World(FRunLevel::Read({ TEXT("S..^.."), TEXT("######") }));
	for (int32 Count = 0; Count < 120 && World.Falls == 0; ++Count) World.Step({ 1.f, false, false }, Frame);
	TestEqual(TEXT("F02.R2 가시에 닿으면 돌아간다"), World.Falls, 1);
	TestTrue(TEXT("시작 자리"), World.Position.Equals(World.Level.Start, 1.0));
	return true;
}

#endif
