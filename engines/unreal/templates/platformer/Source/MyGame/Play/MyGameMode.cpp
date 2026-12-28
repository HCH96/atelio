#include "Play/MyGameMode.h"

#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/DirectionalLight.h"
#include "Engine/GameViewportClient.h"
#include "Engine/SkyLight.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/SpectatorPawn.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Styling/CoreStyle.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
	const FLinearColor Ground(0.34f, 0.17f, 0.09f), Grass(0.16f, 0.45f, 0.10f), Hill(0.16f, 0.34f, 0.36f), Haze(0.24f, 0.44f, 0.50f), Red(0.85f, 0.10f, 0.05f), Gold(1.0f, 0.62f, 0.05f), Steel(0.45f, 0.48f, 0.52f), White(0.9f, 0.9f, 0.9f);
	constexpr float StepLength = 1.f / 120.f;
	/** 규칙의 가로 X, 세로 Y를 세상의 X와 Z로 옮긴다. 카메라는 +Y에서 -Y를 본다. 그래야 X가 커질수록 화면의 오른쪽이다. Depth가 크면 멀다. */
	FVector Place(const FVector2D& Spot, double Depth = 0.0) { return FVector(Spot.X, -Depth, Spot.Y); }
}

AMyGameMode::AMyGameMode()
{
	PrimaryActorTick.bCanEverTick = true;
	DefaultPawnClass = nullptr;
}

AStaticMeshActor* AMyGameMode::Put(const TCHAR* Shape, const FVector2D& Spot, const FVector& Size, const FLinearColor& Color, double Depth)
{
	AStaticMeshActor* Piece = GetWorld()->SpawnActor<AStaticMeshActor>(Place(Spot, Depth), FRotator::ZeroRotator);
	Piece->SetMobility(EComponentMobility::Movable);
	UStaticMeshComponent* Mesh = Piece->GetStaticMeshComponent();
	Mesh->SetStaticMesh(LoadObject<UStaticMesh>(nullptr, *FString::Printf(TEXT("/Engine/BasicShapes/%s.%s"), Shape, Shape)));
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	UMaterialInstanceDynamic* Paint = UMaterialInstanceDynamic::Create(LoadObject<UMaterialInterface>(nullptr, TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial")), Piece);
	Paint->SetVectorParameterValue(TEXT("Color"), Color);
	Mesh->SetMaterial(0, Paint);
	Piece->SetActorScale3D(Size / 100.0); // 기본 모양은 한 변이 100이다.
	Pieces.Add(Piece);
	return Piece;
}

void AMyGameMode::Build()
{
	for (AStaticMeshActor* Piece : Pieces) if (Piece) Piece->Destroy();
	Pieces.Empty();
	CoinPieces.Empty();
	World = MakeUnique<FRunWorld>(FRunLevel::First());
	World->Tuning = Tuning;
	const FRunLevel& Level = World->Level;
	const float Tile = FRunLevel::Tile;
	// 멀리 보이는 언덕. 규칙과는 상관없다. 배경은 세로로 긴 화면에서도 아래가 비지 않게 깊이 내린다.
	Put(TEXT("Cube"), FVector2D(2400.0, -9050.0), FVector(30000.0, 100.0, 20000.0), Haze, 6000.0);
	for (int32 Index = 0; Index < 9; ++Index) Put(TEXT("Sphere"), FVector2D(-2600.0 + Index * 1450.0, -900.0), FVector(2600.0, 900.0, 2300.0 + 400.0 * (Index % 3)), Hill, 3600.0);
	// 옆으로 이어진 땅은 하나로 묶어 그린다.
	for (int32 Row = 0; Row < Level.Rows.Num(); ++Row)
	{
		const double Y = (Level.Rows.Num() - Row - 0.5) * Tile;
		for (int32 Column = 0; Column < Level.Rows[Row].Len(); ++Column)
		{
			if (Level.Rows[Row][Column] != TEXT('#')) continue;
			const int32 From = Column;
			const bool bTop = !Level.IsSolid((Column + 0.5) * Tile, Y + Tile);
			while (Column + 1 < Level.Rows[Row].Len() && Level.Rows[Row][Column + 1] == TEXT('#') && !Level.IsSolid((Column + 1.5) * Tile, Y + Tile) == bTop) ++Column;
			const double Width = (Column - From + 1) * Tile;
			const FVector2D Middle(From * Tile + Width / 2.0, Y);
			Put(TEXT("Cube"), Middle, FVector(Width, 300.0, Tile), Ground);
			if (bTop) Put(TEXT("Cube"), Middle + FVector2D(0.0, Tile / 2.0 - 10.0), FVector(Width + 2.0, 306.0, 22.0), Grass);
		}
	}
	for (const FVector2D& Spike : Level.Spikes) Put(TEXT("Cone"), Spike - FVector2D(0.0, 15.0), FVector(80.0, 80.0, 70.0), Steel);
	for (const FVector2D& Coin : Level.Coins) CoinPieces.Emplace(Coin, Put(TEXT("Sphere"), Coin, FVector(50.0, 20.0, 50.0), Gold));
	Put(TEXT("Cube"), Level.Flag + FVector2D(0.0, 40.0), FVector(10.0, 10.0, 180.0), White);
	Put(TEXT("Cube"), Level.Flag + FVector2D(45.0, 100.0), FVector(80.0, 6.0, 50.0), Red);
	Hero = Put(TEXT("Cube"), World->Position, FVector(World->Tuning.HalfSize * 2.0), Red);
}

void AMyGameMode::StartPlay()
{
	Super::StartPlay();
	ADirectionalLight* Sun = GetWorld()->SpawnActor<ADirectionalLight>(FVector::ZeroVector, FRotator(-42.0, -55.0, 0.0));
	Sun->SetMobility(EComponentMobility::Movable);
	Sun->GetLightComponent()->SetIntensity(6.f);
	Cast<UDirectionalLightComponent>(Sun->GetLightComponent())->SetAtmosphereSunLight(true);
	GetWorld()->SpawnActor<ASkyAtmosphere>();
	ASkyLight* Sky = GetWorld()->SpawnActor<ASkyLight>();
	Sky->GetLightComponent()->SetMobility(EComponentMobility::Movable);
	Sky->GetLightComponent()->bRealTimeCapture = true;
	Sky->GetLightComponent()->MarkRenderStateDirty();

	Build();
	Camera = GetWorld()->SpawnActor<ACameraActor>(FVector::ZeroVector, FRotator(-6.0, -90.0, 0.0));
	Camera->GetCameraComponent()->SetFieldOfView(55.f);
	Camera->GetCameraComponent()->bConstrainAspectRatio = false;
	if (APlayerController* Player = GetWorld()->GetFirstPlayerController()) Player->SetViewTarget(Camera);

	const FSlateFontInfo Font = FCoreStyle::GetDefaultFontStyle("Bold", 26);
	Overlay = SNew(SOverlay)
		+ SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top).Padding(28.f) [ SAssignNew(LeftText, STextBlock).Font(Font).ShadowOffset(FVector2D(1.5, 1.5)) ]
		+ SOverlay::Slot().HAlign(HAlign_Fill).VAlign(VAlign_Top).Padding(28.f, 110.f) [ SAssignNew(MiddleText, STextBlock).AutoWrapText(true).Justification(ETextJustify::Center).Font(Font).ShadowOffset(FVector2D(1.5, 1.5)) ];
	if (UGameViewportClient* View = GetWorld()->GetGameViewport()) View->AddViewportWidgetContent(Overlay.ToSharedRef());
}

void AMyGameMode::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UGameViewportClient* View = GetWorld()->GetGameViewport(); View && Overlay.IsValid()) View->RemoveViewportWidgetContent(Overlay.ToSharedRef());
	Super::EndPlay(Reason);
}

FRunInput AMyGameMode::ReadInput() const
{
	FRunInput Input;
	const APlayerController* Player = GetWorld()->GetFirstPlayerController();
	if (!Player) return Input;
	const auto Held = [Player](const FKey& One, const FKey& Other) { return Player->IsInputKeyDown(One) || Player->IsInputKeyDown(Other); };
	Input.Move = (Held(EKeys::Right, EKeys::D) ? 1.f : 0.f) - (Held(EKeys::Left, EKeys::A) ? 1.f : 0.f);
	Input.bJumpHeld = Held(EKeys::SpaceBar, EKeys::Up);
	return Input;
}

void AMyGameMode::Say(const FString& Left, const FString& Middle)
{
	if (LeftText.IsValid()) LeftText->SetText(FText::FromString(Left));
	if (MiddleText.IsValid()) MiddleText->SetText(FText::FromString(Middle));
}

void AMyGameMode::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	if (!World) return;
	const APlayerController* Player = GetWorld()->GetFirstPlayerController();
	if (World->bWon && Player && Player->WasInputKeyJustPressed(EKeys::Enter)) Build();

	World->Tuning = Tuning; // 게임을 하면서 바꾼 숫자가 바로 듣는다.
	FRunInput Input = ReadInput();
	bool bPressed = Input.bJumpHeld && !bJumpWasPressed;
	bJumpWasPressed = Input.bJumpHeld;
	LeftOver = FMath::Min(LeftOver + DeltaTime, 0.1f);
	for (; LeftOver >= StepLength; LeftOver -= StepLength)
	{
		Input.bJumpPressed = bPressed;
		bPressed = false;
		World->Step(Input, StepLength);
	}

	Hero->SetActorLocation(Place(World->Position));
	for (int32 Index = CoinPieces.Num() - 1; Index >= 0; --Index)
	{
		if (World->Level.Coins.Contains(CoinPieces[Index].Key)) continue;
		if (AStaticMeshActor* Coin = CoinPieces[Index].Value.Get()) Coin->Destroy();
		CoinPieces.RemoveAt(Index);
	}
	const FVector Eye(FMath::Max(950.0, World->Position.X + 150.0), 1750.0, 560.0);
	Camera->SetActorLocation(Camera->GetActorLocation().IsZero() ? Eye : FMath::VInterpTo(Camera->GetActorLocation(), Eye, DeltaTime, 6.f));
	Say(FString::Printf(TEXT("동전 %d/%d"), World->Coins, World->Coins + World->Level.Coins.Num()), World->bWon ? TEXT("도착! Enter로 처음부터") : World->Position.X < 500.0 ? TEXT("방향키로 걷고 스페이스로 뛰어 깃발까지") : TEXT(""));
}
