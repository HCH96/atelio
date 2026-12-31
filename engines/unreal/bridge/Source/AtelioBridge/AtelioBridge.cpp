// Atelio가 켠 게임 안에서 도는 작은 다리. 멈추고, 찍고, 방금 전 4초를 담고, 키를 대신 눌러 준다.
// -AtelioPort와 -AtelioKey를 주고 켰을 때만 일한다. 이 컴퓨터에서 온, 열쇠가 맞는 부탁만 듣는다.
#include "Async/Async.h"
#include "Components/PrimitiveComponent.h"
#include "Containers/Ticker.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/LocalPlayer.h"
#include "Engine/World.h"
#include "Framework/Application/IInputProcessor.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerState.h"
#include "GameFramework/WorldSettings.h"
#include "HttpPath.h"
#include "HttpServerModule.h"
#include "HttpServerRequest.h"
#include "HttpServerResponse.h"
#include "IHttpRouter.h"
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "Misc/App.h"
#include "Misc/Base64.h"
#include "Misc/CommandLine.h"
#include "Misc/OutputDevice.h"
#include "Misc/Parse.h"
#include "Modules/ModuleManager.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "UnrealClient.h"
#include "Versions.h"
#include "UObject/UObjectIterator.h"
#include "UObject/UnrealType.h"
#include "Widgets/SWindow.h"

#include "Windows/AllowWindowsPlatformTypes.h"
#include <windows.h>
#include "Windows/HideWindowsPlatformTypes.h"

namespace
{
	struct FShotFrame { int64 At = 0; TArray64<uint8> Picture; };
	struct FPicture { TArray<FColor> Pixels; int32 Width = 0; int32 Height = 0; };

	int64 NowMs() { return (FDateTime::UtcNow() - FDateTime(1970, 1, 1)).GetTotalMilliseconds(); }

	/** 게임이 낸 오류를 몇 줄 기억한다. */
	class FErrors : public FOutputDevice
	{
	public:
		virtual void Serialize(const TCHAR* Text, ELogVerbosity::Type Verbosity, const FName& Category) override
		{
			if ((Verbosity & ELogVerbosity::VerbosityMask) > ELogVerbosity::Error || (Verbosity & ELogVerbosity::VerbosityMask) == ELogVerbosity::NoLogging) return;
			if (AtelioVersions::IsEngineNoise(Category, Text)) return;
			FScopeLock Lock(&Guard);
			Lines.Add(FString::Printf(TEXT("%s: %s"), *Category.ToString(), Text).Left(300));
			if (Lines.Num() > 8) Lines.RemoveAt(0);
		}
		virtual bool CanBeUsedOnMultipleThreads() const override { return true; }
		TArray<FString> Read() { FScopeLock Lock(&Guard); return Lines; }
	private:
		FCriticalSection Guard;
		TArray<FString> Lines;
	};
}

class FAtelioBridge : public IModuleInterface, public TSharedFromThis<FAtelioBridge>
{
public:
	virtual void StartupModule() override
	{
		FParse::Value(FCommandLine::Get(), TEXT("AtelioPort="), Port);
		FParse::Value(FCommandLine::Get(), TEXT("AtelioKey="), Key);
		if (Port == 0 || Key.IsEmpty()) return;
		GLog->AddOutputDevice(&Errors);
		bSteady = FParse::Param(FCommandLine::Get(), TEXT("AtelioSteady"));
		if (bSteady) { FApp::SetFixedDeltaTime(1.0 / 60.0); FApp::SetUseFixedTimeStep(true); }
		Ticker = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this, &FAtelioBridge::Tick));
	}
	virtual void ShutdownModule() override
	{
		if (Port == 0 || Key.IsEmpty()) return;
		FTSTicker::GetCoreTicker().RemoveTicker(Ticker);
		if (GLog) GLog->RemoveOutputDevice(&Errors);
		if (Listener.IsValid() && FSlateApplication::IsInitialized()) FSlateApplication::Get().UnregisterInputPreProcessor(Listener);
	}

private:
	// ---- 게임이 보이는 창 ----

	static UGameViewportClient* View() { return GEngine ? GEngine->GameViewport.Get() : nullptr; }
	static UWorld* World() { return View() ? View()->GetWorld() : nullptr; }
	static APlayerController* Player() { return World() ? World()->GetFirstPlayerController() : nullptr; }
	static HWND Window()
	{
		const TSharedPtr<SWindow> Slate = View() ? View()->GetWindow() : nullptr;
		const TSharedPtr<FGenericWindow> Native = Slate.IsValid() ? Slate->GetNativeWindow() : nullptr;
		return Native.IsValid() ? static_cast<HWND>(Native->GetOSWindowHandle()) : nullptr;
	}
	/** 다른 프로그램이 앞에 있어도 창을 앞으로 부른다. 앱이 방금 누른 단추를 이어받는 것이라 허락된 일이다. */
	static void Front(HWND Target)
	{
		if (!Target) return;
		const DWORD Other = GetWindowThreadProcessId(GetForegroundWindow(), nullptr);
		const DWORD Mine = GetCurrentThreadId();
		if (Other != Mine) AttachThreadInput(Other, Mine, 1);
		SetForegroundWindow(Target);
		if (Other != Mine) AttachThreadInput(Other, Mine, 0);
	}
	void Focus()
	{
		if (HWND Mine = Window()) { Front(Mine); ::SetFocus(Mine); }
		if (FSlateApplication::IsInitialized()) FSlateApplication::Get().SetAllUserFocusToGameViewport();
	}
	/** 앱 창의 게임 자리에 딱 맞춰 붙는다. 앱 창을 주인으로 삼아 늘 그 위에 있고, 앱을 내리면 함께 내려간다. */
	void Seat(const FHttpServerRequest& Request)
	{
		HWND Mine = Window();
		if (!Mine) return;
		Owner = reinterpret_cast<HWND>(static_cast<UPTRINT>(FCString::Strtoui64(*Ask(Request, TEXT("owner")), nullptr, 10)));
		if (!bSeated)
		{
			SetWindowLongPtr(Mine, GWL_STYLE, (GetWindowLongPtr(Mine, GWL_STYLE) & ~(WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_POPUP);
			SetWindowLongPtr(Mine, GWL_EXSTYLE, (GetWindowLongPtr(Mine, GWL_EXSTYLE) & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW);
			SetWindowLongPtr(Mine, GWLP_HWNDPARENT, reinterpret_cast<LONG_PTR>(Owner));
			bSeated = true;
		}
		SetWindowPos(Mine, nullptr, Number(Request, TEXT("x")), Number(Request, TEXT("y")), Number(Request, TEXT("w")), Number(Request, TEXT("h")), SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
	}
	void Show(bool bShow)
	{
		if (HWND Mine = Window()) if (bShown != bShow) ShowWindow(Mine, bShow ? SW_SHOWNOACTIVATE : SW_HIDE);
		bShown = bShow;
	}

	// ---- 멈추기 ----

	void Freeze()
	{
		APlayerController* Controller = Player();
		if (bFrozen || !Controller || !World()) return;
		AWorldSettings* Settings = World()->GetWorldSettings();
		bWasPaused = Settings->GetPauserPlayerState() != nullptr; // 게임이 스스로 멈춘 것이면 풀 때도 그대로 둔다.
		if (!bWasPaused) Settings->SetPauserPlayerState(Controller->PlayerState);
		Controller->FlushPressedKeys();
		bFrozen = true;
	}
	/**
	 * 게임을 이만큼만 흘린 뒤 다시 멈춘다. 누르고 있던 키는 그대로 둔다. 화면을 확인할 때 늘 같은 순간을 찍게 한다.
	 * 부탁이 오가는 시간에는 게임이 흐르지 않는다.
	 */
	void Step(double Seconds, const FHttpResultCallback& Done)
	{
		StepLeft = Seconds;
		StepDone = Done;
		if (bFrozen && World() && !bWasPaused) World()->GetWorldSettings()->SetPauserPlayerState(nullptr);
		bFrozen = false;
	}
	void Stepping()
	{
		if (!StepDone) return;
		StepLeft -= FApp::GetDeltaTime();
		if (StepLeft > 0.0) return;
		Stop();
		const FHttpResultCallback Done = StepDone;
		StepDone = nullptr;
		Done(FHttpServerResponse::Create(Text(State()), TEXT("application/json")));
	}
	void Stop()
	{
		APlayerController* Controller = Player();
		if (!Controller) return;
		AWorldSettings* Settings = World()->GetWorldSettings();
		bWasPaused = Settings->GetPauserPlayerState() != nullptr;
		if (!bWasPaused) Settings->SetPauserPlayerState(Controller->PlayerState);
		bFrozen = true;
	}
	void Thaw()
	{
		if (!bFrozen) return;
		bFrozen = false;
		if (!bWasPaused && World()) World()->GetWorldSettings()->SetPauserPlayerState(nullptr);
		Frames.Empty();
	}

	// ---- 찍기 ----

	bool Take(FPicture& Out) const
	{
		const TSharedPtr<SWindow> Slate = View() ? View()->GetWindow() : nullptr;
		if (!Slate.IsValid() || !FSlateApplication::IsInitialized()) return false;
		FIntVector Size;
		if (!FSlateApplication::Get().TakeScreenshot(Slate.ToSharedRef(), Out.Pixels, Size) || Out.Pixels.Num() == 0) return false;
		Out.Width = Size.X;
		Out.Height = Size.Y;
		for (FColor& Pixel : Out.Pixels) Pixel.A = 255;
		return true;
	}
	static TArray64<uint8> Pack(const FPicture& Picture, EImageFormat Format, int32 Quality)
	{
		const TSharedPtr<IImageWrapper> Wrapper = FModuleManager::GetModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper")).CreateImageWrapper(Format);
		if (!Wrapper.IsValid() || !Wrapper->SetRaw(Picture.Pixels.GetData(), static_cast<int64>(Picture.Pixels.Num()) * sizeof(FColor), Picture.Width, Picture.Height, ERGBFormat::BGRA, 8)) return {};
		return Wrapper->GetCompressed(Quality);
	}
	/** 방금 전 4초를 0.25초마다 담는다. 그림을 줄이는 일은 게임이 끊기지 않게 다른 스레드에서 한다. */
	void Film()
	{
		const int64 At = NowMs();
		if (!bFilming || bFrozen || !bShown || bPacking || At - FilmedAt < 250) return;
		FPicture Picture;
		if (!Take(Picture)) return;
		FilmedAt = At;
		bPacking = true;
		AsyncTask(ENamedThreads::AnyBackgroundThreadNormalTask, [this, At, Picture = MoveTemp(Picture)]()
		{
			TArray64<uint8> Packed = Pack(Picture, EImageFormat::JPEG, 80);
			AsyncTask(ENamedThreads::GameThread, [this, At, Packed = MoveTemp(Packed)]() mutable
			{
				Frames.Add({ At, MoveTemp(Packed) });
				if (Frames.Num() > 16) Frames.RemoveAt(0);
				bPacking = false;
			});
		});
	}

	// ---- 대신 누르기 ----

	bool Press(const FString& Name, bool bDown)
	{
		const FKey Button(*Name);
		if (!Button.IsValid() || !FSlateApplication::IsInitialized()) return false;
		FSlateApplication& Slate = FSlateApplication::Get();
		Slate.SetAllUserFocusToGameViewport();
		const uint32* KeyCode = nullptr;
		const uint32* CharCode = nullptr;
		FInputKeyManager::Get().GetCodesFromKey(Button, KeyCode, CharCode);
		const FKeyEvent Event(Button, FModifierKeysState(), 0u, false, CharCode ? *CharCode : 0, KeyCode ? *KeyCode : 0);
		if (bDown) Slate.ProcessKeyDownEvent(Event); else Slate.ProcessKeyUpEvent(Event);
		return true;
	}
	/** 게임 화면의 x, y(0~1) 자리 */
	bool Point(double X, double Y, const FString& Kind)
	{
		const TSharedPtr<SWindow> Slate = View() ? View()->GetWindow() : nullptr;
		if (!Slate.IsValid()) return false;
		const FVector2D Position = FVector2D(Slate->GetPositionInScreen()) + FVector2D(Slate->GetClientSizeInScreen()) * FVector2D(X, Y);
		FSlateApplication& App = FSlateApplication::Get();
		const TSet<FKey> Held = Kind == TEXT("down") ? TSet<FKey>{ EKeys::LeftMouseButton } : TSet<FKey>{};
		const FPointerEvent Event(0, Position, Mouse, Held, Kind == TEXT("move") ? EKeys::Invalid : EKeys::LeftMouseButton, 0, FModifierKeysState());
		Mouse = Position;
		if (Kind == TEXT("move")) App.ProcessMouseMoveEvent(Event);
		else if (Kind == TEXT("down")) App.ProcessMouseButtonDownEvent(Slate->GetNativeWindow(), Event);
		else App.ProcessMouseButtonUpEvent(Event);
		return true;
	}
	/** 그 자리에 보이는 것의 이름. AI가 동그라미 친 것이 무엇인지 안다. */
	TArray<TSharedPtr<FJsonValue>> Look(double X, double Y) const
	{
		TArray<TSharedPtr<FJsonValue>> Found;
		APlayerController* Controller = Player();
		if (!Controller || !View()) return Found;
		FVector2D Size;
		View()->GetViewportSize(Size);
		FVector From, Way;
		if (!Controller->DeprojectScreenPositionToWorld(Size.X * X, Size.Y * Y, From, Way)) return Found;
		// 부딪히지 않는 것도 보이면 찾는다. 가까운 것부터 셋까지
		TArray<TPair<double, FString>> Seen;
		for (TObjectIterator<UPrimitiveComponent> It; It; ++It)
		{
			const AActor* Actor = It->GetOwner();
			// 엔진이 디버그하려고 넣어 둔 것은 게임에 보이는 것이 아니다.
			if (Actor && Actor->GetClass()->GetName().StartsWith(TEXT("GameplayDebugger"))) continue;
			if (It->GetWorld() != World() || !Actor || !It->IsVisible() || !It->IsRegistered()) continue;
			const FBox Box = It->Bounds.GetBox();
			FVector Hit, Normal;
			float Time = 0;
			if (!FMath::LineExtentBoxIntersection(Box, From, From + Way * 100000.0, FVector::ZeroVector, Hit, Normal, Time)) continue;
			Seen.Add({ FVector::Dist(From, Hit), FString::Printf(TEXT("%s (%s) %s 위치 %s"), *Actor->GetName(), *Actor->GetClass()->GetName(), *It->GetName(), *Actor->GetActorLocation().ToCompactString()) });
		}
		Seen.Sort([](const TPair<double, FString>& One, const TPair<double, FString>& Other) { return One.Key < Other.Key; });
		for (int32 Index = 0; Index < FMath::Min(3, Seen.Num()); ++Index) Found.Add(MakeShared<FJsonValueString>(Seen[Index].Value));
		return Found;
	}

	// ---- 숫자 맞추기 ----

	/** 이 게임 폴더 안의 C++이나 블루프린트로 만든 것인지. 엔진의 것은 건드리지 않는다. */
	bool IsMine(const UClass* Class)
	{
		if (const bool* Known = MyClasses.Find(Class)) return *Known;
		bool bMine = false;
		for (const UClass* One = Class; One && !bMine; One = One->GetSuperClass())
		{
			const FString Package = One->GetOutermost()->GetName();
			FString Module;
			if (Package.StartsWith(TEXT("/Game/"))) bMine = true;
			else if (Package.Split(TEXT("/Script/"), nullptr, &Module) && FModuleManager::Get().IsModuleLoaded(*Module))
			{
				const FString File = FPaths::ConvertRelativePathToFull(FModuleManager::Get().GetModuleFilename(*Module));
				bMine = FPaths::IsUnderDirectory(File, FPaths::ConvertRelativePathToFull(FPaths::ProjectDir()));
			}
		}
		return MyClasses.Add(Class, bMine);
	}
	/** 이름이 같고 지금 값도 같은 숫자를 새 값으로 바꾼다. 새로 생길 것도 같은 값을 갖게 기본값까지 바꾼다. 바꾼 개수를 돌려준다. */
	int32 Tune(const FString& Name, double Now, double Value)
	{
		const FString Id = FString::Printf(TEXT("%s|%.6g"), *Name, Now);
		const double Last = Tuned.Contains(Id) ? Tuned[Id] : Now;
		const auto Same = [](double One, double Other) { return FMath::Abs(One - Other) <= FMath::Max(1.0, FMath::Abs(Other)) * 1e-5; };
		int32 Count = 0;
		for (TObjectIterator<UObject> It(RF_NoFlags); It; ++It)
		{
			UObject* Thing = *It;
			const AActor* Holder = Thing->GetTypedOuter<AActor>();
			if (!IsMine(Thing->GetClass()) && !(Holder && IsMine(Holder->GetClass()))) continue;
			for (TPropertyValueIterator<FNumericProperty> Each(Thing->GetClass(), Thing); Each; ++Each)
			{
				const FNumericProperty* Property = Each.Key();
				if (Property->IsEnum() || Property->GetName() != Name) continue;
				void* Place = const_cast<void*>(Each.Value());
				const double Old = Property->IsFloatingPoint() ? Property->GetFloatingPointPropertyValue(Place) : static_cast<double>(Property->GetSignedIntPropertyValue(Place));
				if (!Same(Old, Last) && !Same(Old, Now)) continue;
				if (Property->IsFloatingPoint()) Property->SetFloatingPointPropertyValue(Place, Value); else Property->SetIntPropertyValue(Place, static_cast<int64>(FMath::RoundToInt64(Value)));
				++Count;
			}
		}
		Tuned.Add(Id, Value);
		return Count;
	}

	// ---- 주고받기 ----

	static FString Ask(const FHttpServerRequest& Request, const TCHAR* Name) { const FString* Value = Request.QueryParams.Find(Name); return Value ? *Value : FString(); }
	static double Number(const FHttpServerRequest& Request, const TCHAR* Name) { return FCString::Atod(*Ask(Request, Name)); }
	static FString Text(const TSharedRef<FJsonObject>& Object)
	{
		FString Out;
		FJsonSerializer::Serialize(Object, TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Out));
		return Out;
	}
	TSharedRef<FJsonObject> State()
	{
		const TSharedRef<FJsonObject> Out = MakeShared<FJsonObject>();
		Out->SetBoolField(TEXT("ready"), Player() != nullptr && World()->HasBegunPlay());
		Out->SetBoolField(TEXT("frozen"), bFrozen);
		Out->SetNumberField(TEXT("marks"), Marks);
		Out->SetStringField(TEXT("map"), World() ? World()->GetMapName() : FString());
		HWND Mine = Window();
		Out->SetBoolField(TEXT("focused"), Mine && GetForegroundWindow() == Mine);
		FVector2D Size(0, 0);
		if (View()) View()->GetViewportSize(Size);
		Out->SetNumberField(TEXT("w"), Size.X);
		Out->SetNumberField(TEXT("h"), Size.Y);
		TArray<TSharedPtr<FJsonValue>> Lines;
		for (const FString& Line : Errors.Read()) Lines.Add(MakeShared<FJsonValueString>(Line));
		Out->SetArrayField(TEXT("errors"), Lines);
		return Out;
	}
	void Route(const TCHAR* Path, TFunction<TUniquePtr<FHttpServerResponse>(const FHttpServerRequest&)> Do)
	{
		Router->BindRoute(FHttpPath(Path), EHttpServerRequestVerbs::VERB_GET, AtelioVersions::Handle([this, Do](const FHttpServerRequest& Request, const FHttpResultCallback& Done)
		{
			Done(Ask(Request, TEXT("key")) == Key ? Do(Request) : FHttpServerResponse::Error(EHttpServerResponseCodes::Denied));
			return true;
		}));
	}
	void Simple(const TCHAR* Path, TFunction<void(const FHttpServerRequest&)> Do)
	{
		Route(Path, [this, Do](const FHttpServerRequest& Request) { Do(Request); return FHttpServerResponse::Create(Text(State()), TEXT("application/json")); });
	}
	void Listen()
	{
		Router = FHttpServerModule::Get().GetHttpRouter(Port, true);
		if (!Router.IsValid()) return;
		Simple(TEXT("/state"), [](const FHttpServerRequest&) {});
		Simple(TEXT("/freeze"), [this](const FHttpServerRequest&) { Freeze(); });
		Router->BindRoute(FHttpPath(TEXT("/step")), EHttpServerRequestVerbs::VERB_GET, AtelioVersions::Handle([this](const FHttpServerRequest& Request, const FHttpResultCallback& Done)
		{
			if (Ask(Request, TEXT("key")) != Key) Done(FHttpServerResponse::Error(EHttpServerResponseCodes::Denied));
			else Step(Number(Request, TEXT("ms")) / 1000.0, Done);
			return true;
		}));
		Simple(TEXT("/thaw"), [this](const FHttpServerRequest&) { Thaw(); Show(true); Focus(); });
		Simple(TEXT("/hide"), [this](const FHttpServerRequest&) { Show(false); });
		Simple(TEXT("/show"), [this](const FHttpServerRequest&) { Show(true); });
		Simple(TEXT("/focus"), [this](const FHttpServerRequest&) { Focus(); });
		Simple(TEXT("/seat"), [this](const FHttpServerRequest& Request) { Seat(Request); });
		Simple(TEXT("/film"), [this](const FHttpServerRequest& Request) { bFilming = Ask(Request, TEXT("on")) == TEXT("1"); });
		Simple(TEXT("/key"), [this](const FHttpServerRequest& Request) { Press(Ask(Request, TEXT("name")), Ask(Request, TEXT("down")) == TEXT("1")); });
		Simple(TEXT("/point"), [this](const FHttpServerRequest& Request) { Point(Number(Request, TEXT("x")), Number(Request, TEXT("y")), Ask(Request, TEXT("kind"))); });
		Simple(TEXT("/exec"), [this](const FHttpServerRequest& Request) { const FString Line = Ask(Request, TEXT("line")); if (APlayerController* Controller = Player()) Controller->ConsoleCommand(Line, false); else if (GEngine && World()) GEngine->Exec(World(), *Line); });
		Simple(TEXT("/quit"), [](const FHttpServerRequest&) { FPlatformMisc::RequestExit(false); });
		Route(TEXT("/look"), [this](const FHttpServerRequest& Request)
		{
			const TSharedRef<FJsonObject> Out = MakeShared<FJsonObject>();
			Out->SetArrayField(TEXT("elements"), Look(Number(Request, TEXT("x")), Number(Request, TEXT("y"))));
			return FHttpServerResponse::Create(Text(Out), TEXT("application/json"));
		});
		Route(TEXT("/tune"), [this](const FHttpServerRequest& Request)
		{
			const TSharedRef<FJsonObject> Out = MakeShared<FJsonObject>();
			Out->SetNumberField(TEXT("found"), Tune(Ask(Request, TEXT("name")), Number(Request, TEXT("now")), Number(Request, TEXT("value"))));
			return FHttpServerResponse::Create(Text(Out), TEXT("application/json"));
		});
		Route(TEXT("/shot"), [this](const FHttpServerRequest& Request)
		{
			FPicture Picture;
			if (!Take(Picture)) return FHttpServerResponse::Error(EHttpServerResponseCodes::ServerError);
			// 앱에서 멈췄을 때는 빨리 보여 주는 것이 먼저다.
			const bool bQuick = Ask(Request, TEXT("quick")) == TEXT("1");
			const TArray64<uint8> Packed = Pack(Picture, bQuick ? EImageFormat::JPEG : EImageFormat::PNG, bQuick ? 93 : 0);
			return FHttpServerResponse::Create(TArray<uint8>(Packed.GetData(), static_cast<int32>(Packed.Num())), bQuick ? TEXT("image/jpeg") : TEXT("image/png"));
		});
		Route(TEXT("/frames"), [this](const FHttpServerRequest&)
		{
			const TSharedRef<FJsonObject> Out = MakeShared<FJsonObject>();
			TArray<TSharedPtr<FJsonValue>> All;
			for (const FShotFrame& Frame : Frames)
			{
				const TSharedRef<FJsonObject> One = MakeShared<FJsonObject>();
				One->SetNumberField(TEXT("at"), Frame.At);
				One->SetStringField(TEXT("image"), FBase64::Encode(Frame.Picture.GetData(), static_cast<uint32>(Frame.Picture.Num())));
				All.Add(MakeShared<FJsonValueObject>(One));
			}
			Out->SetArrayField(TEXT("frames"), All);
			return FHttpServerResponse::Create(Text(Out), TEXT("application/json"));
		});
		FHttpServerModule::Get().StartAllListeners();
	}

	/** 게임 안에서 F2를 누르면 그 자리에서 멈추고 앱 창으로 손을 옮긴다. */
	class FListener : public IInputProcessor
	{
	public:
		explicit FListener(FAtelioBridge& InBridge) : Bridge(InBridge) {}
		virtual void Tick(const float, FSlateApplication&, TSharedRef<ICursor>) override {}
		virtual bool HandleKeyDownEvent(FSlateApplication&, const FKeyEvent& Event) override
		{
			if (Event.GetKey() != EKeys::F2 || Event.IsRepeat()) return Event.GetKey() == EKeys::F2;
			Bridge.Freeze();
			Bridge.Marks += 1;
			return true;
		}
	private:
		FAtelioBridge& Bridge;
	};

	bool Tick(float)
	{
		if (!bListening && FSlateApplication::IsInitialized())
		{
			bListening = true;
			FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
			Listener = MakeShared<FListener>(*this);
			FSlateApplication::Get().RegisterInputPreProcessor(Listener, 0);
			Listen();
			GAreScreenMessagesEnabled = false; // 셰이더 준비 같은 엔진의 말이 게임 화면을 덮지 않게 한다.
		}
		// 확인할 때는 켜지자마자 멈춰 둔다. 그래야 켜지는 데 걸린 시간과 상관없이 늘 처음부터 센다.
		if (bSteady && !bBegun && Player() && World()->HasBegunPlay()) { bBegun = true; Stop(); }
		Stepping();
		Film();
		return true;
	}

	bool bSteady = false;
	bool bBegun = false;
	double StepLeft = 0.0;
	FHttpResultCallback StepDone;
	TMap<const UClass*, bool> MyClasses;
	TMap<FString, double> Tuned;
	int32 Port = 0;
	FString Key;
	FErrors Errors;
	FTSTicker::FDelegateHandle Ticker;
	TSharedPtr<IHttpRouter> Router;
	TSharedPtr<FListener> Listener;
	TArray<FShotFrame> Frames;
	int64 FilmedAt = 0;
	int32 Marks = 0;
	HWND Owner = nullptr;
	FVector2D Mouse = FVector2D::ZeroVector;
	bool bListening = false;
	bool bFilming = false;
	bool bPacking = false;
	bool bFrozen = false;
	bool bWasPaused = false;
	bool bSeated = false;
	bool bShown = true;
};

IMPLEMENT_MODULE(FAtelioBridge, AtelioBridge)
