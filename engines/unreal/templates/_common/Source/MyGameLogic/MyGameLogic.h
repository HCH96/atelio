// 이 모듈의 모든 .cpp가 먼저 읽는다. 처음 값만 넣고 쓰지 않는 변수도 컴파일 오류로 만든다. 엔진의 화면 헤더도 걸려서 MyGame에는 넣지 않는다.
#pragma once

#include "CoreMinimal.h"

#pragma warning(error: 4101 4189)
