// 게임의 시작. 규칙을 돌리고, 그 상태를 화면에 보여 준다.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "Logic/GameRules.h"
#include "MyGameMode.generated.h"

UCLASS()
class AMyGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AMyGameMode();
	virtual void StartPlay() override;
	virtual void Tick(float DeltaTime) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	FGameRules Rules;
	TSharedPtr<SWidget> Overlay;
};
