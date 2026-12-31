// 언리얼 버전마다 다른 것은 이 파일에만 둔다. 버전 번호를 적지 않고, 그 버전의 엔진이 받는 모양을 컴파일할 때 알아낸다.
#pragma once

#include <type_traits>
#include "HttpRequestHandler.h"

namespace AtelioVersions
{
	/** 주소를 처리하는 함수. 5.1은 함수를 그대로, 5.4는 델리게이트로 감싸 받는다. */
	template <typename Handler, typename Work>
	Handler Wrap(Work&& Do)
	{
		if constexpr (std::is_constructible_v<TFunction<bool(const FHttpServerRequest&, const FHttpResultCallback&)>, Work> && std::is_same_v<Handler, TFunction<bool(const FHttpServerRequest&, const FHttpResultCallback&)>>) return Handler(Forward<Work>(Do));
		else return Handler::CreateLambda(Forward<Work>(Do));
	}
	template <typename Work>
	FHttpRequestHandler Handle(Work&& Do) { return Wrap<FHttpRequestHandler>(Forward<Work>(Do)); }

	/** 게임과 상관없이 엔진이 켜지면서 스스로 내는 오류. 5.9는 CommonUI가 입력이 준비되기 전에 입력 모드를 바꾸려 한다. */
	inline bool IsEngineNoise(const FName& Category, const TCHAR* Text)
	{
		return Category == TEXT("LogEnhancedInput") && FCString::Strstr(Text, TEXT("InputMode] Null player input")) != nullptr;
	}
}
