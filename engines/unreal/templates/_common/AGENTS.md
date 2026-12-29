# 프로젝트 규칙

무엇을 만드는지: {{이름}}. 언리얼 {{버전}} C++ 게임. 에디터에서 만든 에셋 없이 코드만으로 켜진다.

## 구조

- `Source/MyGameLogic/` 게임 규칙과 상태만 담는 모듈. 평범한 구조체로 만들어 테스트에서 그대로 부른다. `.cpp`에 구현한 함수에는 `MYGAMELOGIC_API`를 붙여야 다른 모듈에서 부를 수 있다. 시간은 `DeltaTime`으로, 난수는 `FRandomStream`으로 받아 쓴다.
- `Source/MyGame/Play/` 화면과 입력. 규칙이 준 상태를 액터와 글자로 보여 준다. 시작은 `MyGameMode`다.
- `Source/MyGame/Tests/` 자동화 테스트. 규칙만 시험한다. 이름은 `Game.<파일>.<무엇>`이다. 예: `IMPLEMENT_SIMPLE_AUTOMATION_TEST(FJumpTest, "Game.RunRules.Jump", EAutomationTestFlags::ApplicationContextMask | EAutomationTestFlags::ProductFilter)`

## 지킬 것

- 문서에 없는 기능은 만들지 않는다. 필요해 보이면 묻는다.
- 요청과 관계없는 정리는 하지 않는다.
{{분리}}- `Source/MyGameLogic/`의 게임 규칙 코드는 액터, 입력, 화면을 쓰지 않는다. `MyGameLogic.Build.cs`에 `Engine`, `Slate` 같은 모듈이 없어 쓰면 컴파일되지 않는다. 모듈을 더하지 않는다.
{{분리}}- 새 게임 규칙은 `Source/MyGameLogic/`에 만든다. 화면 코드는 규칙이 준 상태를 보여 주기만 한다.
- 안 쓰는 변수를 남기지 않는다. `Source/MyGameLogic/`에 있으면 컴파일되지 않는다.
- 플러그인, 마켓플레이스 에셋, 외부 라이브러리를 더하지 않는다. 모양과 재질은 엔진에 들어 있는 `/Engine/BasicShapes/`를 쓴다.
- `.uasset`과 `.umap`은 글자로 고칠 수 없는 파일이다. 만들거나 바꾸지 않는다. 꼭 필요하면 무엇을 에디터에서 바꿔야 하는지 묻는다.
- 언리얼 버전을 올리거나 내리지 않는다. 새 버전에만 있는 기능은 쓰지 않는다.
- 숫자로 정하는 느낌(속도, 뛰는 힘)은 `MyGameLogic/`의 설정 구조체 한곳에 이름을 붙여 둔다.
- 화면에 나오는 글은 한국어다. 소스 파일은 UTF-8로 저장하고 글은 `TEXT("...")`로 쓴다.

기획, 명세, 작업 문서의 위치는 `docs/README.md`에 있다. 필요한 문서의 필요한 부분만 읽는다.
