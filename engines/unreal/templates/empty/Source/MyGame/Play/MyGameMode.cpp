#include "Play/MyGameMode.h"

#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Styling/CoreStyle.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

AMyGameMode::AMyGameMode()
{
	PrimaryActorTick.bCanEverTick = true;
	DefaultPawnClass = nullptr;
}

void AMyGameMode::StartPlay()
{
	Super::StartPlay();
	Overlay = SNew(SOverlay) + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center) [ SNew(STextBlock).Text(FText::FromString(TEXT("빈 게임이에요. 아이디어를 말해 보세요"))).Font(FCoreStyle::GetDefaultFontStyle("Bold", 26)) ];
	if (UGameViewportClient* View = GetWorld()->GetGameViewport()) View->AddViewportWidgetContent(Overlay.ToSharedRef());
}

void AMyGameMode::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UGameViewportClient* View = GetWorld()->GetGameViewport(); View && Overlay.IsValid()) View->RemoveViewportWidgetContent(Overlay.ToSharedRef());
	Super::EndPlay(Reason);
}

void AMyGameMode::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	Rules.Step(DeltaTime);
}
