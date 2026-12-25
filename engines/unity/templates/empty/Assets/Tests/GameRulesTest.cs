using NUnit.Framework;

public class GameRulesTest
{
    [Test] public void 시간이_흐른다()
    {
        var rules = new GameRules();
        rules.Step(0.5f);
        Assert.That(rules.Seconds, Is.EqualTo(0.5f));
    }
}
