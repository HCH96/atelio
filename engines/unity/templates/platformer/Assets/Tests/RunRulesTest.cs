// 규칙만 시험한다. 화면은 만들지 않는다.
using NUnit.Framework;
using UnityEngine;

public class RunRulesTest
{
    const float Frame = 1f / 60f;
    static void Run(RunWorld world, RunInput input, float seconds) { for (float time = 0f; time < seconds; time += Frame) world.Step(input, Frame); }
    static RunWorld Flat() { var world = new RunWorld(new RunLevel("...........", "...........", "...........", "S..........", "###########")); Run(world, default, 0.3f); return world; }

    [Test] public void F01_R1_1초에_여섯_칸쯤_걷는다()
    {
        RunWorld world = Flat();
        float from = world.position.x;
        Run(world, new RunInput { move = 1f }, 1f);
        Assert.That(world.position.x - from, Is.InRange(5f, 6.4f));
    }

    static float Height(float held)
    {
        RunWorld world = Flat();
        float from = world.position.y, top = from;
        for (float time = 0f; time < 0.8f; time += Frame) { world.Step(new RunInput { jumpHeld = time < held, jumpPressed = time == 0f }, Frame); top = Mathf.Max(top, world.position.y); }
        return top - from;
    }
    [Test] public void F01_R2_오래_누르면_더_높이_뛴다() => Assert.That(Height(0.6f), Is.GreaterThan(Height(0.05f) + 0.6f));

    [Test] public void F02_R1_R3_동전을_모으고_깃발에_닿으면_끝난다()
    {
        var world = new RunWorld(new RunLevel("S.o..F", "######"));
        Run(world, new RunInput { move = 1f }, 1.5f);
        Assert.That(world.coins, Is.EqualTo(1));
        Assert.That(world.won, Is.True);
    }

    [Test] public void F02_R2_가시에_닿으면_처음으로_돌아간다()
    {
        var world = new RunWorld(new RunLevel("S..^..", "######"));
        for (int count = 0; count < 120 && world.falls == 0; count++) world.Step(new RunInput { move = 1f }, Frame);
        Assert.That(world.falls, Is.EqualTo(1));
        Assert.That(world.position, Is.EqualTo(world.level.start));
    }
}
