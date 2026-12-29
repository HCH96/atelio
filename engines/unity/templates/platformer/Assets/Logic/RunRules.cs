// 게임 규칙과 상태. 화면, 입력, 시간을 모르므로 테스트에서 그대로 부를 수 있다. 한 칸이 1이고 Y가 위다.
using System;
using System.Collections.Generic;

/** 자리와 속도. 규칙 코드는 유니티를 쓰지 않아 좌표도 여기서 정한다. */
public struct Spot
{
    public float x, y;
    public Spot(float x, float y) { this.x = x; this.y = y; }
}

/** 느낌을 정하는 숫자는 모두 여기에 둔다. Atelio에서 게임을 하면서 막대로 맞출 수 있다. */
[Serializable]
public class RunTuning
{
    public float speed = 6.25f;
    public float gravity = 52.5f;
    public float jump = 18f;
    /** 일찍 뗐을 때 남는 솟는 힘 */
    public float jumpCut = 0.45f;
    /** 발판에서 떨어진 뒤에도 뛸 수 있는 시간 */
    public float coyoteTime = 0.09f;
    /** 땅에 닿기 전에 미리 눌러도 되는 시간 */
    public float jumpBuffer = 0.1f;
    public float fallSpeed = 22.5f;
    public float halfSize = 0.35f;
}

public struct RunInput
{
    /** -1 왼쪽, 1 오른쪽 */
    public float move;
    public bool jumpHeld;
    public bool jumpPressed;
}

public class RunLevel
{
    public string[] rows;
    public readonly List<Spot> coins = new List<Spot>();
    public readonly List<Spot> spikes = new List<Spot>();
    public Spot start;
    public Spot flag;

    /** 글자로 그린 지도를 읽는다. # 땅, o 동전, ^ 가시, F 깃발, S 시작. 맨 아랫줄이 Y 0이다. */
    public RunLevel(params string[] map)
    {
        rows = map;
        for (int row = 0; row < map.Length; row++)
        {
            for (int column = 0; column < map[row].Length; column++)
            {
                var spot = new Spot(column + 0.5f, map.Length - row - 0.5f);
                switch (map[row][column])
                {
                    case 'o': coins.Add(spot); break;
                    case '^': spikes.Add(spot); break;
                    case 'S': start = spot; break;
                    case 'F': flag = spot; break;
                }
            }
        }
    }

    public bool IsSolid(float x, float y)
    {
        int row = rows.Length - 1 - (int)MathF.Floor(y), column = (int)MathF.Floor(x);
        return row >= 0 && row < rows.Length && column >= 0 && column < rows[row].Length && rows[row][column] == '#';
    }

    public static RunLevel First() => new RunLevel(
        ".......................o........................",
        "......................###...............o.......",
        "...........o.......................o...###......",
        "..........###....o............o...###...........",
        "................###..........###.............F..",
        ".S......o.................o..............o...##.",
        ".....######........^....####....^^....######.##.",
        "##########..############..#############..####.##",
        "##########..############..#############..####.##");
}

public class RunWorld
{
    public readonly RunLevel level;
    public RunTuning tuning = new RunTuning();
    public Spot position;
    public Spot velocity;
    public bool grounded;
    public bool won;
    public int coins;
    public int falls;
    float airTime;
    float jumpWish;

    public RunWorld(RunLevel level)
    {
        this.level = level;
        position = level.start;
    }

    bool IsBlocked(float x, float y)
    {
        float edge = tuning.halfSize - 0.0002f;
        return level.IsSolid(x - edge, y - edge) || level.IsSolid(x + edge, y - edge) || level.IsSolid(x - edge, y + edge) || level.IsSolid(x + edge, y + edge);
    }

    void GoBack()
    {
        falls += 1;
        position = level.start;
        velocity = new Spot(0f, 0f);
        jumpWish = 0f;
        airTime = 1f;
    }

    bool IsNear(Spot spot, float distance) => MathF.Abs(spot.x - position.x) < distance && MathF.Abs(spot.y - position.y) < distance;

    public void Step(RunInput input, float seconds)
    {
        if (won) return;
        velocity.x += (input.move * tuning.speed - velocity.x) * (1f - MathF.Exp(-seconds * (grounded ? 18f : 10f)));

        // 조금 일찍 누르거나 발판에서 막 떨어진 뒤에 눌러도 뛰게 해 준다.
        jumpWish = input.jumpPressed ? tuning.jumpBuffer : MathF.Max(0f, jumpWish - seconds);
        airTime = grounded ? 0f : airTime + seconds;
        if (jumpWish > 0f && airTime <= tuning.coyoteTime)
        {
            velocity.y = tuning.jump;
            jumpWish = 0f;
            airTime = 1f;
            grounded = false;
        }
        if (velocity.y > 0f && !input.jumpHeld) velocity.y *= MathF.Pow(tuning.jumpCut, seconds * 20f);
        velocity.y = MathF.Max(-tuning.fallSpeed, velocity.y - tuning.gravity * seconds);

        float nextX = position.x + velocity.x * seconds;
        if (IsBlocked(nextX, position.y)) velocity.x = 0f; else position.x = nextX;
        float nextY = position.y + velocity.y * seconds;
        if (IsBlocked(position.x, nextY))
        {
            grounded = velocity.y <= 0f;
            if (grounded) position.y = MathF.Ceiling(nextY - tuning.halfSize) + tuning.halfSize;
            velocity.y = 0f;
        }
        else
        {
            position.y = nextY;
            grounded = false;
        }

        coins += level.coins.RemoveAll(coin => IsNear(coin, 0.7f));
        if (position.y < -3f || level.spikes.Exists(spike => IsNear(spike, 0.6f))) GoBack();
        else if (IsNear(level.flag, 0.85f)) won = true;
    }
}
