// 게임 규칙과 상태. 화면, 입력, 시간을 모르므로 테스트에서 그대로 부를 수 있다.

public class GameRules
{
    public float Seconds { get; private set; }

    public void Step(float seconds) => Seconds += seconds;
}
