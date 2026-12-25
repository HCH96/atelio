// 규칙만 시험한다. 화면과 액터는 만들지 않는다.
#include "Logic/GameRules.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGameTimeTest, "Game.GameRules.Time", EAutomationTestFlags::ApplicationContextMask | EAutomationTestFlags::ProductFilter)
bool FGameTimeTest::RunTest(const FString&)
{
	FGameRules Rules;
	Rules.Step(0.5f);
	TestEqual(TEXT("시간이 흐른다"), Rules.Time, 0.5f);
	return true;
}

#endif
