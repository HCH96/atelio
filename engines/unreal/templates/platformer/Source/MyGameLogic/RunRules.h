// 게임 규칙과 상태. 화면, 입력, 액터를 모르므로 테스트에서 그대로 부를 수 있다. 단위는 cm와 초, Y가 위다.
#pragma once

#include "CoreMinimal.h"
#include "RunRules.generated.h"

/** 느낌을 정하는 숫자는 모두 여기에 둔다. UPROPERTY를 붙이면 Atelio에서 게임을 하면서 막대로 맞출 수 있다. */
USTRUCT()
struct FRunTuning
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere) float Speed = 625.f;
	UPROPERTY(EditAnywhere) float Gravity = 5250.f;
	UPROPERTY(EditAnywhere) float Jump = 1800.f;
	/** 일찍 뗐을 때 남는 솟는 힘 */
	UPROPERTY(EditAnywhere) float JumpCut = 0.45f;
	/** 발판에서 떨어진 뒤에도 뛸 수 있는 시간 */
	UPROPERTY(EditAnywhere) float CoyoteTime = 0.09f;
	/** 땅에 닿기 전에 미리 눌러도 되는 시간 */
	UPROPERTY(EditAnywhere) float JumpBuffer = 0.1f;
	UPROPERTY(EditAnywhere) float FallSpeed = 2250.f;
	UPROPERTY(EditAnywhere) float HalfSize = 35.f;
};

struct FRunInput
{
	/** -1 왼쪽, 1 오른쪽 */
	float Move = 0.f;
	bool bJumpHeld = false;
	bool bJumpPressed = false;
};

struct MYGAMELOGIC_API FRunLevel
{
	static constexpr float Tile = 100.f;
	TArray<FString> Rows;
	TArray<FVector2D> Coins;
	TArray<FVector2D> Spikes;
	FVector2D Start = FVector2D::ZeroVector;
	FVector2D Flag = FVector2D::ZeroVector;

	bool IsSolid(double X, double Y) const;
	/** 글자로 그린 지도를 읽는다. # 땅, o 동전, ^ 가시, F 깃발, S 시작. 맨 아랫줄이 Y 0이다. */
	static FRunLevel Read(const TArray<FString>& Map);
	static FRunLevel First();
};

struct MYGAMELOGIC_API FRunWorld
{
	FRunLevel Level;
	FRunTuning Tuning;
	FVector2D Position = FVector2D::ZeroVector;
	FVector2D Velocity = FVector2D::ZeroVector;
	float Facing = 1.f;
	bool bGrounded = false;
	bool bWon = false;
	float AirTime = 0.f;
	float JumpWish = 0.f;
	int32 Coins = 0;
	int32 Falls = 0;

	explicit FRunWorld(const FRunLevel& InLevel);
	void Step(const FRunInput& Input, float DeltaTime);

private:
	bool IsBlocked(double X, double Y) const;
	void GoBack();
};
