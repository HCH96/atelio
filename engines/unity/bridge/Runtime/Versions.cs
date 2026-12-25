// 유니티 버전마다 다른 것은 이 파일에만 둔다.
using UnityEngine;

namespace Atelio
{
    static class Versions
    {
        /** 켜져 있는 것을 모두 찾는다. */
        public static T[] All<T>() where T : Object
        {
#if UNITY_6000_4_OR_NEWER
            return Object.FindObjectsByType<T>();
#elif UNITY_2022_2_OR_NEWER
            return Object.FindObjectsByType<T>(FindObjectsSortMode.None);
#else
            return Object.FindObjectsOfType<T>();
#endif
        }
    }
}
