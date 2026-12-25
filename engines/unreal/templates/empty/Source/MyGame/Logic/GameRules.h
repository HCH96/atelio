// 게임 규칙과 상태. 화면, 입력, 액터를 모르므로 테스트에서 그대로 부를 수 있다.
#pragma once

#include "CoreMinimal.h"

struct FGameRules
{
	float Time = 0.f;
	void Step(float DeltaTime) { Time += DeltaTime; }
};
