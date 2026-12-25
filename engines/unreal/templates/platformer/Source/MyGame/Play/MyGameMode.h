// 게임의 시작. 규칙을 한 걸음씩 돌리고, 그 상태를 화면에 보여 준다.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "Logic/RunRules.h"
#include "MyGameMode.generated.h"

class ACameraActor;
class AStaticMeshActor;
class STextBlock;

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
	AStaticMeshActor* Put(const TCHAR* Shape, const FVector2D& Spot, const FVector& Size, const FLinearColor& Color, double Depth = 0.0);
	void Build();
	FRunInput ReadInput() const;
	void Say(const FString& Left, const FString& Middle);

	UPROPERTY(EditAnywhere) FRunTuning Tuning;
	TUniquePtr<FRunWorld> World;
	/** 화면 프레임과 상관없이 늘 같은 길이로 나눠 돌린다. 그래야 컴퓨터가 달라도 느낌이 같다. */
	float LeftOver = 0.f;
	bool bJumpWasPressed = false;

	UPROPERTY() TObjectPtr<ACameraActor> Camera;
	UPROPERTY() TObjectPtr<AStaticMeshActor> Hero;
	UPROPERTY() TArray<TObjectPtr<AStaticMeshActor>> Pieces;
	/** 동전의 자리와 모양. 규칙에서 사라지면 화면에서도 지운다. */
	TArray<TPair<FVector2D, TWeakObjectPtr<AStaticMeshActor>>> CoinPieces;

	TSharedPtr<SWidget> Overlay;
	TSharedPtr<STextBlock> LeftText;
	TSharedPtr<STextBlock> MiddleText;
};
