using System.Globalization;
using Axis.Expressions.Evaluation;
using Axis.Expressions.Parsing;
using Axis.Expressions.Syntax;
using Axis.Expressions.Typing;

namespace Axis.Expressions.Tests;

public sealed class ExpressionInterpreterTests
{
    private static readonly Dictionary<string, ExpressionType> _fields = new()
    {
        ["t"] = ExpressionType.Text,
        ["i"] = ExpressionType.Integer,
        ["d"] = ExpressionType.Decimal,
        ["b"] = ExpressionType.Boolean,
        ["c"] = ExpressionType.Boolean,
        ["dt"] = ExpressionType.Date,
        ["ts"] = ExpressionType.DateTime,
        ["e"] = ExpressionType.Enum("status", ["draft", "submitted"]),
        ["r"] = ExpressionType.Reference("department"),
    };

    private static readonly ExpressionScope _scope = new(_fields);

    private static readonly Guid _sales = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000011");
    private static readonly Guid _support = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000012");
    private static readonly Guid _shipment = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000031");
    private static readonly Guid _binh = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000021");

    /// <summary>A value for every field, so that no result is <c>null</c> unless the expression makes it so.</summary>
    private static readonly Dictionary<string, object?> _setValues = new()
    {
        ["t"] = "a",
        ["i"] = 3L,
        ["d"] = 2.5m,
        ["b"] = true,
        ["c"] = false,
        ["dt"] = new DateOnly(2026, 10, 8),
        ["ts"] = new DateTimeOffset(2026, 10, 8, 2, 30, 0, TimeSpan.Zero),
        ["e"] = "draft",
        ["r"] = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000001"),
    };

    [Theory]
    [InlineData("0.1 + 0.2 == 0.3")]
    [InlineData("0.3 - 0.1 == 0.2")]
    [InlineData("1.1 * 1.1 == 1.21")]
    [InlineData("1 + 0.5 == 1.5")]
    [InlineData("2 == 2.00")]
    public void Decimal_arithmetic_is_exact(string text)
    {
        Assert.Equal(true, Evaluate(text).Value);
    }

    [Theory]
    [InlineData("1 / 3", "0.33333333333333333333")]
    [InlineData("2 / 3", "0.66666666666666666667")]
    [InlineData("-2 / 3", "-0.66666666666666666667")]
    [InlineData("1 / 8", "0.12500000000000000000")]
    [InlineData("0.00000000000000000001 / 2", "0.00000000000000000001")]
    [InlineData("0.00000000000000000001 / 3", "0.00000000000000000000")]
    // A quotient whose whole-number part leaves no room for 20 digits keeps as many as fit.
    [InlineData("10000000000 / 3", "3333333333.3333333333333333333")]
    [InlineData("9223372036854775807 / 7", "1317624576693539401.0000000000")]
    [InlineData("9223372036854775807 / 0.001", "9223372036854775807000.000000")]
    public void Division_rounds_half_away_from_zero_to_20_digits_or_as_many_as_fit(string text, string expected)
    {
        var value = Assert.IsType<decimal>(Evaluate(text).Value);
        Assert.Equal(expected, value.ToString(CultureInfo.InvariantCulture));
    }

    [Theory]
    // 10^-14 squared needs 28 digits after the point, which fits.
    [InlineData("0.00000000000001", "0.0000000000000000000000000001")]
    [InlineData("1.5", "2.25")]
    public void A_decimal_product_that_fits_is_exact(string d, string expected)
    {
        var value = Assert.IsType<decimal>(Evaluate("d * d", ("d", decimal.Parse(d, CultureInfo.InvariantCulture))).Value);
        Assert.Equal(expected, value.ToString(CultureInfo.InvariantCulture));
    }

    [Theory]
    [InlineData("9223372036854775807 + 1", 20)]
    [InlineData("i + 1", 2)]
    [InlineData("i * 2", 2)]
    [InlineData("0 - i - 2", 6)]
    public void Integer_overflow_is_a_run_time_error(string text, int offset)
    {
        var error = EvaluateFails(text, ("i", long.MaxValue));

        Assert.Equal(ExpressionRuntimeErrorKind.IntegerOverflow, error.Kind);
        Assert.Equal(offset, error.Offset);
        Assert.EndsWith($"is outside the integer range at character {offset + 1}.", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Negating_the_smallest_integer_is_an_overflow()
    {
        var error = EvaluateFails("-i", ("i", long.MinValue));

        Assert.Equal(ExpressionRuntimeErrorKind.IntegerOverflow, error.Kind);
        Assert.Equal(0, error.Offset);
    }

    [Theory]
    // Past the largest decimal.
    [InlineData("d + 1", "79228162514264337593543950335", 2)]
    [InlineData("d * 2", "79228162514264337593543950335", 2)]
    [InlineData("0 - d - 1", "79228162514264337593543950335", 6)]
    // Too many digits: the sum needs 29 significant digits, which decimal would round.
    [InlineData("d + 0.1", "9999999999999999999999999999", 2)]
    // 10^-15 squared needs 30 digits after the point.
    [InlineData("d * d", "0.000000000000001", 2)]
    // A quotient whose whole-number part alone does not fit.
    [InlineData("d / 0.1", "79228162514264337593543950335", 2)]
    public void A_decimal_result_that_cannot_be_held_exactly_is_a_run_time_error(string text, string d, int offset)
    {
        var error = EvaluateFails(text, ("d", decimal.Parse(d, CultureInfo.InvariantCulture)));

        Assert.Equal(ExpressionRuntimeErrorKind.DecimalOverflow, error.Kind);
        Assert.Equal(offset, error.Offset);
        Assert.EndsWith($"cannot be held exactly as a decimal at character {offset + 1}.", error.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("1 / 0", 2)]
    [InlineData("1.5 / 0.0", 4)]
    [InlineData("d / i", 2)]
    public void Division_by_zero_is_a_run_time_error(string text, int offset)
    {
        var error = EvaluateFails(text, ("d", 1m), ("i", 0L));

        Assert.Equal(ExpressionRuntimeErrorKind.DivisionByZero, error.Kind);
        Assert.Equal(offset, error.Offset);
        Assert.Equal($"Division by zero at character {offset + 1}.", error.Message);
    }

    [Theory]
    [InlineData("date('2026-13-45') == dt", "'2026-13-45' is not a valid date at character 1.")]
    [InlineData("dt == date('2026-02-29')", "'2026-02-29' is not a valid date at character 7.")]
    [InlineData("ts == dateTime('2026-10-08T09:30:00')", "'2026-10-08T09:30:00' is not a valid date-time at character 7.")]
    [InlineData("ts == dateTime('2026-10-08T24:00:00Z')", "'2026-10-08T24:00:00Z' is not a valid date-time at character 7.")]
    [InlineData("ts == dateTime('2026-10-08T09:30:00.1234567Z')", "'2026-10-08T09:30:00.1234567Z' is not a valid date-time at character 7.")]
    [InlineData("ts == dateTime('0001-01-01T00:00:00+01:00')", "'0001-01-01T00:00:00+01:00' is not a valid date-time at character 7.")]
    public void A_date_literal_that_is_not_a_valid_date_is_a_run_time_error(string text, string message)
    {
        // The type checker rejects these literals, so only a tree that skipped it reaches this guard.
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var result = ExpressionInterpreter.Evaluate(parsed.Expression, new ExpressionCheckResult(ExpressionType.Boolean, null), Values([]));
        Assert.False(result.Succeeded, $"Expected a run-time error for '{text}', got {result.Value}.");
        var error = result.Error;

        Assert.Equal(ExpressionRuntimeErrorKind.InvalidDateLiteral, error.Kind);
        Assert.Equal(message, error.Message);
    }

    [Fact]
    public void Date_literals_read_the_record_API_forms()
    {
        Assert.Equal(new DateOnly(2026, 10, 8), Evaluate("date('2026-10-08')").Value);
        Assert.Equal(
            new DateTimeOffset(2026, 10, 8, 2, 30, 0, 500, TimeSpan.Zero),
            Evaluate("dateTime('2026-10-08t09:30:00.5+07:00')").Value);
        Assert.Equal(TimeSpan.Zero, Assert.IsType<DateTimeOffset>(Evaluate("dateTime('2026-10-08T09:30:00-05:00')").Value).Offset);
    }

    [Theory]
    [InlineData("i + 1")]
    [InlineData("1 - i")]
    [InlineData("d * 2")]
    [InlineData("-i")]
    [InlineData("i > 0")]
    [InlineData("dt <= date('2026-10-08')")]
    [InlineData("null < 1")]
    // Null is checked before errors, so these are null rather than errors.
    [InlineData("null / 0")]
    [InlineData("i / 0")]
    [InlineData("9223372036854775807 + i")]
    public void Arithmetic_and_ordering_propagate_null(string text)
    {
        var result = Evaluate(text, ("i", null), ("d", null), ("dt", null));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Null(result.Value);
    }

    [Theory]
    [InlineData("null == null", true)]
    [InlineData("i == null", true)]
    [InlineData("i != null", false)]
    [InlineData("i == 1", false)]
    [InlineData("i != 1", true)]
    [InlineData("t != 'a'", true)]
    [InlineData("i is null", true)]
    [InlineData("i is not null", false)]
    [InlineData("i in (1, 2)", false)]
    [InlineData("not (i in (1))", true)]
    [InlineData("not t in ('a', 'b')", true)]
    public void Equality_and_membership_are_null_safe(string text, bool expected)
    {
        Assert.Equal(expected, Evaluate(text, ("i", null), ("t", null)).Value);
    }

    [Theory]
    [InlineData(true, true, true, true)]
    [InlineData(true, false, false, true)]
    [InlineData(true, null, null, true)]
    [InlineData(false, true, false, true)]
    [InlineData(false, false, false, false)]
    [InlineData(false, null, false, null)]
    [InlineData(null, true, null, true)]
    [InlineData(null, false, false, null)]
    [InlineData(null, null, null, null)]
    public void And_and_or_are_three_valued(bool? b, bool? c, bool? and, bool? or)
    {
        Assert.Equal(and, Evaluate("b and c", ("b", b), ("c", c)).Value);
        Assert.Equal(or, Evaluate("b or c", ("b", b), ("c", c)).Value);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(null, null)]
    public void Not_is_three_valued(bool? b, bool? expected)
    {
        Assert.Equal(expected, Evaluate("not b", ("b", b)).Value);
    }

    [Theory]
    [InlineData("false and 1 / 0 > 0", false)]
    [InlineData("true or 1 / 0 > 0", true)]
    [InlineData("i == 0 or 10 / i > 5", true)]
    public void And_and_or_do_not_evaluate_the_right_side_when_the_left_decides(string text, bool expected)
    {
        var result = Evaluate(text, ("i", 0L));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Theory]
    [InlineData("i == 3.0", true)]
    [InlineData("i in (1, 3.00)", true)]
    [InlineData("i < d", false)]
    [InlineData("d >= 2.50", true)]
    [InlineData("t == 'A'", false)]
    [InlineData("e == 'draft'", true)]
    [InlineData("e in ('submitted')", false)]
    [InlineData("b != c", true)]
    [InlineData("r == r", true)]
    [InlineData("dt in (date('2026-10-07'), date('2026-10-08'))", true)]
    [InlineData("ts == dateTime('2026-10-08T09:30:00+07:00')", true)]
    [InlineData("ts < dateTime('2026-10-08T02:30:00.000001Z')", true)]
    public void Comparisons_follow_the_value_rules(string text, bool expected)
    {
        Assert.Equal(expected, Evaluate(text).Value);
    }

    [Fact]
    public void Evaluation_stops_when_the_step_budget_runs_out()
    {
        // 2^14 leaves make 32,767 nodes. The division by zero is evaluated last, after the budget has run out.
        var expression = Sum(1 << 14, new BinaryNode(5, BinaryOperator.Divide, new IntegerLiteral(4, 1), new IntegerLiteral(6, 0)));

        var result = ExpressionInterpreter.Evaluate(expression, new ExpressionCheckResult(ExpressionType.Decimal, null), Values([]));

        Assert.False(result.Succeeded);
        Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, result.Error.Kind);
        Assert.EndsWith("ran past its budget of 10000 steps at character 2.", result.Error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Evaluation_may_use_the_whole_step_budget()
    {
        // 5,000 leaves make 9,999 nodes, and the minus on top makes 10,000.
        var exact = new UnaryNode(0, UnaryOperator.Negate, Sum(5_000, new IntegerLiteral(0, 1)));
        var over = new UnaryNode(0, UnaryOperator.Negate, exact);
        var checkedType = new ExpressionCheckResult(ExpressionType.Integer, null);

        Assert.Equal(-5_000L, ExpressionInterpreter.Evaluate(exact, checkedType, Values([])).Value);
        Assert.Equal(
            ExpressionRuntimeErrorKind.StepBudgetExhausted,
            ExpressionInterpreter.Evaluate(over, checkedType, Values([])).Error?.Kind);
    }

    [Theory]
    [InlineData(3L, true)]
    [InlineData(0L, false)]
    [InlineData(null, null)]
    public void A_rule_call_gives_the_result_of_the_rule_body(long? i, bool? expected)
    {
        var isPositive = Rule("IsPositive", "value > 0", ExpressionType.Boolean, ("value", ExpressionType.Integer));

        var result = EvaluateWithRules("IsPositive(i)", [isPositive], ("i", i));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Fact]
    public void A_rule_body_can_call_another_rule()
    {
        var isPositive = Rule("IsPositive", "value > 0", ExpressionType.Boolean, ("value", ExpressionType.Integer));
        var bothPositive = Rule(
            "BothPositive", "isPositive(a) and IsPositive(b)", ExpressionType.Boolean, [isPositive], ("a", ExpressionType.Integer), ("b", ExpressionType.Integer));

        Assert.Equal(true, EvaluateWithRules("BothPositive(i, 1)", [bothPositive]).Value);
        Assert.Equal(false, EvaluateWithRules("BothPositive(i, -1)", [bothPositive]).Value);
    }

    [Fact]
    public void An_integer_becomes_a_decimal_for_a_decimal_parameter_or_result()
    {
        // The parameter is a decimal, so value / 2 sees 3 as 3.0 and the result is a decimal.
        var half = Rule("Half", "value / 2", ExpressionType.Decimal, ("value", ExpressionType.Decimal));
        var three = Rule("Three", "3", ExpressionType.Decimal);
        var same = Rule("Same", "value", ExpressionType.Decimal, ("value", ExpressionType.Decimal));

        Assert.Equal(1.5m, Assert.IsType<decimal>(EvaluateWithRules("Half(i)", [half]).Value));
        Assert.Equal(3m, Assert.IsType<decimal>(EvaluateWithRules("Three()", [three]).Value));
        Assert.Equal(3m, Assert.IsType<decimal>(EvaluateWithRules("Same(i)", [same]).Value));
    }

    [Fact]
    public void The_steps_of_a_rule_body_count_against_the_caller_budget()
    {
        // 5,000 leaves make 9,999 nodes in the body, and the call makes 10,000.
        var body = Sum(5_000, new IntegerLiteral(0, 1));
        var big = new ExpressionRule("Big", [], ExpressionType.Integer)
        {
            Body = body,
            BodyCheck = new ExpressionCheckResult(ExpressionType.Integer, null),
        };

        Assert.Equal(5_000L, EvaluateWithRules("Big()", [big]).Value);
        var over = EvaluateWithRules("-Big()", [big]);
        Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, over.Error?.Kind);
    }

    [Fact]
    public void A_validation_that_fans_out_through_rule_calls_stops_at_the_step_budget()
    {
        // F0 adds one, and each level above calls the one below 4 times: 8 nested levels and 4^7 leaf calls.
        var rule = Rule("F0", "x + 1", ExpressionType.Integer, ("x", ExpressionType.Integer));
        for (var k = 1; k <= 7; k++)
        {
            var below = $"F{k - 1}(x)";
            rule = Rule($"F{k}", $"{below} + {below} + {below} + {below}", ExpressionType.Integer, [rule], ("x", ExpressionType.Integer));
        }

        var (result, steps) = EvaluateWithRulesCountingSteps("F7(i) > 0", [rule]);

        // Every charge is one step, so the budget is used up exactly and the evaluation stops there.
        Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, result.Error?.Kind);
        Assert.Equal(ExpressionLimits.MaxSteps, steps);
    }

    [Fact]
    public void Text_doubled_through_rule_calls_stops_at_the_step_budget()
    {
        // D1 doubles its text, and each level above applies the one below twice, so D8 would double it 2^7 times.
        var rule = Rule("D1", "concat(s, s)", ExpressionType.Text, ("s", ExpressionType.Text));
        for (var k = 2; k <= 8; k++)
        {
            rule = Rule($"D{k}", $"D{k - 1}(D{k - 1}(s))", ExpressionType.Text, [rule], ("s", ExpressionType.Text));
        }

        var (result, steps) = EvaluateWithRulesCountingSteps("length(D8(t)) > 0", [rule]);

        // A concat charges one step for each 1,000 characters of its result, so the charge that
        // fails can come before the last step is used. The bound is that no step past the budget is taken.
        Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, result.Error?.Kind);
        Assert.InRange(steps, ExpressionLimits.MaxSteps / 2, ExpressionLimits.MaxSteps);
    }

    [Theory]
    // The call and its 10 names are 11 steps. 10 × 998,900 characters add 9,989 more, which makes exactly 10,000.
    [InlineData(998_900, true)]
    [InlineData(999_000, false)]
    public void A_concat_costs_one_step_for_every_full_thousand_characters_it_builds(int length, bool succeeds)
    {
        var result = Evaluate("concat(t, t, t, t, t, t, t, t, t, t)", ("t", new string('a', length)));

        if (succeeds)
        {
            Assert.True(result.Succeeded, result.Error?.Message);
            Assert.Equal(10 * length, Assert.IsType<string>(result.Value).Length);
        }
        else
        {
            Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, result.Error?.Kind);
        }
    }

    [Theory]
    [InlineData(3L, true)]
    [InlineData(0L, false)]
    public void A_qualified_call_gives_the_result_of_the_module_rule_body(long i, bool expected)
    {
        var isPositive = Rule("IsPositive", "value > 0", ExpressionType.Boolean, ("value", ExpressionType.Integer)) with { Module = "departments" };
        var parsed = ExpressionParser.Parse("departments:IsPositive(i)");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var check = ExpressionTypeChecker.Check(parsed.Expression, new ExpressionScope(_fields, [isPositive], modules: ["departments"]), ExpressionType.Boolean);
        Assert.True(check.Succeeded, check.Diagnostic?.Message);

        var result = ExpressionInterpreter.Evaluate(parsed.Expression, check, Values([("i", (object?)i)]));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Fact]
    public void A_qualified_call_without_a_resolved_rule_is_never_a_built_in_function()
    {
        // The check belongs to another expression, so it holds no rule for the call.
        var parsed = ExpressionParser.Parse("departments:abs(i)");
        var other = ExpressionParser.Parse("i");
        Assert.True(parsed.Succeeded);
        Assert.True(other.Succeeded);
        var check = ExpressionTypeChecker.Check(other.Expression, new ExpressionScope(_fields), ExpressionType.Null);

        Assert.Throws<InvalidOperationException>(() => ExpressionInterpreter.Evaluate(parsed.Expression, check, Values([("i", (object?)-1L)])));
    }

    [Fact]
    public void A_rule_known_only_by_its_signature_is_a_bug_to_evaluate()
    {
        var signature = new ExpressionRule("IsPositive", [new ExpressionRuleParameter("value", ExpressionType.Integer)], ExpressionType.Boolean);

        Assert.Throws<InvalidOperationException>(() => EvaluateWithRules("IsPositive(i)", [signature]));
    }

    [Fact]
    public void Now_gives_the_time_the_caller_supplies_for_every_call()
    {
        var now = new DateTimeOffset(2026, 10, 10, 8, 30, 0, TimeSpan.Zero);

        Assert.Equal(now, Assert.IsType<DateTimeOffset>(EvaluateAt("now()", now, _scope, Values([])).Value));
        Assert.Equal(true, EvaluateAt("now() == now()", now, _scope, Values([])).Value);
        Assert.Equal(true, EvaluateAt("now() > dateTime('2026-10-10T08:29:59Z')", now, _scope, Values([])).Value);
    }

    [Fact]
    public void Now_in_a_rule_body_gives_the_caller_time()
    {
        var now = new DateTimeOffset(2026, 10, 10, 8, 30, 0, TimeSpan.Zero);
        var stamp = Rule("Stamp", "now()", ExpressionType.DateTime);

        var result = EvaluateAt("Stamp()", now, new ExpressionScope(_fields, [stamp]), Values([]));

        Assert.Equal(now, result.Value);
    }

    [Fact]
    public void Now_in_an_aggregate_item_gives_the_caller_time()
    {
        var now = new DateTimeOffset(2026, 10, 10, 8, 30, 0, TimeSpan.Zero);

        var result = EvaluateOver("max(lines, now())", Rows((1, 1m, true), (2, 2m, false)), now);

        Assert.Equal(now, result.Value);
    }

    [Fact]
    public void Now_without_the_caller_time_is_a_bug_to_evaluate()
    {
        Assert.Throws<InvalidOperationException>(() => Evaluate("now()"));
    }

    [Fact]
    public void Accountable_user_and_decision_task_give_the_accountability_the_caller_supplies()
    {
        var accountability = new ExpressionAccountability("jordan", "0d2c5a39-52f1-4a0b-8d0e-5a2f7c1b9e11");

        Assert.Equal("jordan", EvaluateAccountability("accountableUser()", accountability).Value);
        Assert.Equal("0d2c5a39-52f1-4a0b-8d0e-5a2f7c1b9e11", EvaluateAccountability("decisionTask()", accountability).Value);
        Assert.Equal("jordan:0d2c5a39-52f1-4a0b-8d0e-5a2f7c1b9e11", EvaluateAccountability("concat(accountableUser(), ':', decisionTask())", accountability).Value);
    }

    [Fact]
    public void Accountable_user_and_decision_task_give_null_when_the_instance_has_none()
    {
        var accountability = new ExpressionAccountability(null, null);

        Assert.Null(EvaluateAccountability("accountableUser()", accountability).Value);
        Assert.Null(EvaluateAccountability("decisionTask()", accountability).Value);
        Assert.Equal(true, EvaluateAccountability("decisionTask() is null", accountability).Value);
    }

    [Fact]
    public void Accountable_user_and_decision_task_without_the_accountability_are_a_bug_to_evaluate()
    {
        Assert.Throws<InvalidOperationException>(() => EvaluateAccountability("accountableUser()", null));
        Assert.Throws<InvalidOperationException>(() => EvaluateAccountability("decisionTask()", null));
    }

    [Fact]
    public void Accountable_user_in_an_aggregate_item_gives_the_accountability()
    {
        var items = new ExpressionScope(new Dictionary<string, ExpressionType> { ["name"] = ExpressionType.Text });
        var scope = new ExpressionScope(_fields, collections: [new ExpressionCollection("software", "Software", items)]);
        var parsed = ExpressionParser.Parse("any(software, name == accountableUser())");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null, stepSet: true);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);

        var result = ExpressionInterpreter.Evaluate(
            parsed.Expression, checkedType, Values([("software", Software("alpha", "jordan"))]), accountability: new ExpressionAccountability("jordan", null));

        Assert.Equal(true, result.Value);
    }

    private static ExpressionEvaluationResult EvaluateAccountability(string text, ExpressionAccountability? accountability)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, _scope, ExpressionType.Null, stepSet: true);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([]), accountability: accountability);
    }

    private static readonly TimeZoneInfo _saigon = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh");

    private static readonly DateTimeOffset _newYearsEveEvening = new(2026, 12, 31, 18, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData("Asia/Ho_Chi_Minh", "2027-01-01")]
    [InlineData("UTC", "2026-12-31")]
    [InlineData("America/Los_Angeles", "2026-12-31")]
    [InlineData("Pacific/Kiritimati", "2027-01-01")]
    public void Today_is_the_date_of_the_transaction_time_in_the_time_zone(string zone, string date)
    {
        var result = EvaluateAt("today()", _newYearsEveEvening, _scope, Values([]), TimeZoneInfo.FindSystemTimeZoneById(zone));

        Assert.Equal(DateOnly.Parse(date, System.Globalization.CultureInfo.InvariantCulture), Assert.IsType<DateOnly>(result.Value));
    }

    [Theory]
    [InlineData("Asia/Ho_Chi_Minh", "2027-01-01")]
    [InlineData("UTC", "2026-12-31")]
    public void To_date_is_the_date_of_an_instant_in_the_time_zone(string zone, string date)
    {
        var timeZone = TimeZoneInfo.FindSystemTimeZoneById(zone);
        var expected = DateOnly.Parse(date, System.Globalization.CultureInfo.InvariantCulture);

        var literal = EvaluateAt("toDate(dateTime('2026-12-31T18:00:00Z'))", _newYearsEveEvening, _scope, Values([]), timeZone);
        var offset = EvaluateAt("toDate(dateTime('2027-01-01T01:00:00+07:00'))", _newYearsEveEvening, _scope, Values([]), timeZone);
        var field = EvaluateAt("toDate(ts) == date('2026-10-08')", _newYearsEveEvening, _scope, Values([]), timeZone);

        Assert.Equal(expected, Assert.IsType<DateOnly>(literal.Value));
        Assert.Equal(expected, Assert.IsType<DateOnly>(offset.Value));
        Assert.Equal(true, field.Value);
    }

    [Fact]
    public void To_date_of_null_is_null()
    {
        Assert.Null(EvaluateAt("toDate(null)", _newYearsEveEvening, _scope, Values([]), _saigon).Value);
        Assert.Null(EvaluateAt("toDate(ts)", _newYearsEveEvening, _scope, Values([("ts", null)]), _saigon).Value);
    }

    [Fact]
    public void Today_and_to_date_work_in_a_rule_body_and_an_aggregate_item()
    {
        var stamp = Rule("Stamp", "today()", ExpressionType.Date);

        var inRule = EvaluateAt("Stamp()", _newYearsEveEvening, new ExpressionScope(_fields, [stamp]), Values([]), _saigon);

        Assert.Equal(new DateOnly(2027, 1, 1), inRule.Value);
    }

    [Fact]
    public void Today_and_to_date_without_the_time_zone_are_a_bug_to_evaluate()
    {
        Assert.Throws<InvalidOperationException>(() => EvaluateAt("today()", _newYearsEveEvening, _scope, Values([])));
        Assert.Throws<InvalidOperationException>(() => EvaluateAt("toDate(now())", _newYearsEveEvening, _scope, Values([])));
    }

    [Fact]
    public void Today_without_the_caller_time_is_a_bug_to_evaluate()
    {
        Assert.Throws<InvalidOperationException>(() => Evaluate("today()"));
    }

    public static TheoryData<string, bool> Corpus
    {
        get
        {
            string[] expressions =
            [
                "1", "1.5", "'a'", "true", "null",
                "t", "i", "d", "b", "dt", "ts", "e", "r",
                "date('2026-10-08')", "dateTime('2026-10-08T09:30:00+07:00')",
                "i + i", "i - 1", "i * 2", "i + d", "d - i", "1.5 * i", "i / 2", "d / d", "-i", "-d",
                "null + null", "null * 1", "i + null",
                "i < d", "dt >= date('2026-01-01')", "ts > dateTime('2026-10-08T09:30:00Z')",
                "t == 'a'", "e != 'draft'", "r == r", "i == d",
                "b and c", "b or c", "not b",
                "i is null", "d is not null",
                "i in (1, 2.5)", "e in ('draft', 'submitted')", "dt in (date('2026-10-08'))",
                // A coalesce or if that mixes integer and decimal gives a decimal, even when it picks the integer.
                "coalesce(d, 1)", "coalesce(i, d)", "coalesce(null, 1, 2.5)",
                "if(b, 1, 2.5)", "if(c, 2.5, 1)", "if(b, i, d)",
                "-coalesce(d, 1)", "floor(if(c, d, 1))",
            ];

            var data = new TheoryData<string, bool>();
            foreach (var expression in expressions)
            {
                data.Add(expression, false);
                data.Add(expression, true);
            }

            return data;
        }
    }

    [Theory]
    [MemberData(nameof(Corpus))]
    public void The_run_time_type_of_a_result_matches_its_checked_type(string text, bool fieldsAreNull)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, _scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);

        var values = fieldsAreNull ? _fields.Keys.ToDictionary(name => name, _ => (object?)null) : _setValues;
        var result = ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, new ExpressionValues(values));

        Assert.True(result.Succeeded, result.Error?.Message);
        if (checkedType.Type.Kind == ExpressionTypeKind.Null)
        {
            Assert.Null(result.Value);
        }
        else if (result.Value is not null)
        {
            Assert.Equal(ClrType(checkedType.Type.Kind), result.Value.GetType());
        }
    }

    [Theory]
    // count, sum, min, max, any and all on an empty list follow the reference table.
    [InlineData("count(lines)", 0L)]
    [InlineData("count(lines, ok)", 0L)]
    [InlineData("sum(lines, qty)", 0L)]
    [InlineData("min(lines, qty)", null)]
    [InlineData("max(lines, amount)", null)]
    [InlineData("avg(lines, qty)", null)]
    [InlineData("any(lines, ok)", false)]
    [InlineData("all(lines, ok)", true)]
    [InlineData("first(lines, ok, qty)", null)]
    public void An_aggregate_over_an_empty_list_gives_its_empty_value(string text, object? expected)
    {
        var result = EvaluateOver(text, Rows());

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Fact]
    public void A_decimal_sum_of_an_empty_list_is_a_decimal_zero()
    {
        Assert.Equal(0m, Assert.IsType<decimal>(EvaluateOver("sum(lines, amount)", Rows()).Value));
    }

    [Theory]
    // Null items are skipped, and a null condition counts as false.
    [InlineData("count(lines)", 4L)]
    [InlineData("count(lines, ok)", 1L)]
    [InlineData("count(lines, not ok)", 1L)]
    [InlineData("sum(lines, qty)", 6L)]
    [InlineData("min(lines, qty)", 1L)]
    [InlineData("max(lines, qty)", 3L)]
    [InlineData("any(lines, ok)", true)]
    [InlineData("any(lines, qty > 5)", false)]
    [InlineData("all(lines, qty > 0)", false)]
    [InlineData("all(lines, qty is null or qty > 0)", true)]
    public void An_aggregate_skips_null_items_and_null_conditions(string text, object? expected)
    {
        var lines = Rows((2L, 1.5m, true), (null, null, null), (3L, 0.25m, false), (1L, null, null));

        var result = EvaluateOver(text, lines);

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Fact]
    public void Count_of_a_references_field_is_the_number_of_linked_records()
    {
        var result = EvaluateOverSoftware("count(software)", Software("Office", "Browser"));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(2L, result.Value);
    }

    [Theory]
    [InlineData("Office", true)]
    [InlineData("Browser", false)]
    public void Any_over_a_references_field_tests_the_linked_records(string name, bool expected)
    {
        var result = EvaluateOverSoftware("any(software, name == 'Office')", Software(name, "Editor"));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Fact]
    public void A_null_condition_makes_all_false()
    {
        Assert.Equal(false, EvaluateOver("all(lines, ok)", Rows((1L, null, true), (2L, null, null))).Value);
        Assert.Equal(true, EvaluateOver("all(lines, ok)", Rows((1L, null, true), (2L, null, true))).Value);
    }

    [Fact]
    public void Sum_min_and_max_of_decimals_are_exact_and_keep_the_item_type()
    {
        var lines = Rows((2L, 0.1m, null), (null, 0.2m, null), (3L, null, null));

        Assert.Equal(0.3m, Assert.IsType<decimal>(EvaluateOver("sum(lines, amount)", lines).Value));
        Assert.Equal(0.1m, Assert.IsType<decimal>(EvaluateOver("min(lines, amount)", lines).Value));
        Assert.Equal(5L, Assert.IsType<long>(EvaluateOver("sum(lines, qty)", lines).Value));
        // An integer item widens to a decimal when the item expression is decimal.
        Assert.Equal(2.3m, Assert.IsType<decimal>(EvaluateOver("sum(lines, coalesce(amount, 2))", lines).Value));
    }

    [Fact]
    public void An_all_null_list_sums_to_zero_and_has_no_min_or_max()
    {
        var lines = Rows((null, null, null), (null, null, null));

        Assert.Equal(0L, EvaluateOver("sum(lines, qty)", lines).Value);
        Assert.Equal(0m, EvaluateOver("sum(lines, amount)", lines).Value);
        Assert.Null(EvaluateOver("min(lines, qty)", lines).Value);
        Assert.Null(EvaluateOver("max(lines, amount)", lines).Value);
    }

    [Fact]
    public void Avg_skips_null_items_and_gives_a_decimal_rounded_to_6_digits()
    {
        Assert.Equal(2.5m, Assert.IsType<decimal>(EvaluateOver("avg(lines, qty)", Rows((2L, null, null), (3L, null, null))).Value));

        var lines = Rows((2L, 1.5m, true), (null, null, null), (3L, 0.25m, false), (1L, null, null));
        Assert.Equal(2m, Assert.IsType<decimal>(EvaluateOver("avg(lines, qty)", lines).Value));
        Assert.Equal(0.875m, Assert.IsType<decimal>(EvaluateOver("avg(lines, amount)", lines).Value));

        var thirds = Rows((1L, null, null), (0L, null, null), (0L, null, null));
        Assert.Equal(0.333333m, Assert.IsType<decimal>(EvaluateOver("avg(lines, qty)", thirds).Value));

        var allNull = Rows((null, null, null), (null, null, null));
        Assert.Null(EvaluateOver("avg(lines, qty)", allNull).Value);
        Assert.Null(EvaluateOver("avg(lines, amount)", allNull).Value);
    }

    [Fact]
    public void An_avg_whose_total_overflows_a_decimal_is_a_run_time_error_that_names_avg()
    {
        var result = EvaluateOver("avg(lines, amount)", Rows((null, decimal.MaxValue, null), (null, decimal.MaxValue, null)));

        Assert.False(result.Succeeded);
        Assert.Equal(ExpressionRuntimeErrorKind.DecimalOverflow, result.Error?.Kind);
        Assert.StartsWith("The result of 'avg' cannot be held exactly as a decimal", result.Error?.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Min_and_max_order_dates()
    {
        var lines = (IReadOnlyList<ExpressionValues>)
        [
            Row(null, null, null, new DateOnly(2026, 3, 1)),
            Row(null, null, null, null),
            Row(null, null, null, new DateOnly(2025, 12, 31)),
        ];

        Assert.Equal(new DateOnly(2025, 12, 31), EvaluateOver("min(lines, due)", lines).Value);
        Assert.Equal(new DateOnly(2026, 3, 1), EvaluateOver("max(lines, due)", lines).Value);
    }

    [Fact]
    public void An_integer_sum_past_the_range_is_an_overflow_at_the_call()
    {
        var result = EvaluateOver("1 + sum(lines, qty)", Rows((long.MaxValue, null, null), (1L, null, null)));

        Assert.False(result.Succeeded);
        Assert.Equal(ExpressionRuntimeErrorKind.IntegerOverflow, result.Error.Kind);
        Assert.Equal(4, result.Error.Offset);
    }

    [Theory]
    [InlineData("first(lines, qty > 1, qty)", 2L)]
    [InlineData("first(lines, qty > 2, qty)", 3L)]
    [InlineData("first(lines, ok, qty)", 1L)]
    [InlineData("first(lines, qty > 99, qty)", null)]
    public void First_gives_the_item_of_the_first_matching_row_in_list_order(string text, object? expected)
    {
        var lines = Rows((1L, null, true), (2L, null, true), (3L, null, null), (4L, null, false));

        var result = EvaluateOver(text, lines);

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(expected, result.Value);
    }

    [Fact]
    public void First_evaluates_only_the_item_of_the_picked_row()
    {
        var result = EvaluateOver("first(lines, qty == 2, 10 / qty)", Rows((0L, null, null), (2L, null, null)));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(5m, Assert.IsType<decimal>(result.Value));
    }

    [Fact]
    public void First_evaluates_the_condition_of_every_row()
    {
        var result = EvaluateOver("first(lines, qty / qty > 0, qty)", Rows((1L, null, null), (0L, null, null)));

        Assert.Equal(ExpressionRuntimeErrorKind.DivisionByZero, result.Error?.Kind);
    }

    [Fact]
    public void First_of_a_decimal_item_is_a_decimal()
    {
        var result = EvaluateOver("first(lines, qty > 1, amount)", Rows((1L, 1m, null), (2L, 2m, null)));

        Assert.Equal(2m, Assert.IsType<decimal>(result.Value));
    }

    [Fact]
    public void First_with_a_reference_item_gives_the_id_of_the_picked_row()
    {
        var first = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000041");
        var second = Guid.Parse("0199a9e5-7c1e-7000-8000-000000000042");
        var steps = new[]
        {
            new ExpressionValues(new Dictionary<string, object?> { ["decided"] = false, ["approver"] = first }),
            new ExpressionValues(new Dictionary<string, object?> { ["decided"] = true, ["approver"] = second }),
            new ExpressionValues(new Dictionary<string, object?> { ["decided"] = true, ["approver"] = first }),
        };
        var items = new ExpressionScope(new Dictionary<string, ExpressionType>
        {
            ["decided"] = ExpressionType.Boolean,
            ["approver"] = ExpressionType.Reference("Employee"),
        });
        var scope = new ExpressionScope(_fields, collections: [new ExpressionCollection("steps", "Step", items)]);
        var parsed = ExpressionParser.Parse("first(steps, decided, approver)");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);

        var result = ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([("steps", steps)]));

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(second, result.Value);
    }

    [Fact]
    public void Every_row_is_evaluated_so_a_later_error_is_reported()
    {
        var result = EvaluateOver("any(lines, qty / qty > 0)", Rows((1L, null, null), (0L, null, null)));

        Assert.Equal(ExpressionRuntimeErrorKind.DivisionByZero, result.Error?.Kind);
    }

    [Fact]
    public void Each_row_of_an_aggregate_counts_against_the_step_budget()
    {
        // The call is one step and each row's item is one more: 1 + 9,999 is the whole budget.
        var within = EvaluateOver("sum(lines, qty)", Rows([.. Enumerable.Repeat<(long?, decimal?, bool?)>((1L, null, null), 9_999)]));
        var over = EvaluateOver("sum(lines, qty)", Rows([.. Enumerable.Repeat<(long?, decimal?, bool?)>((1L, null, null), 10_000)]));

        Assert.Equal(9_999L, within.Value);
        Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, over.Error?.Kind);
    }

    [Fact]
    public void Each_row_of_an_aggregate_through_a_path_counts_against_the_step_budget()
    {
        // The call is one step, the reference part of the path is one more, and each row's item is one more.
        var within = EvaluateOverPath("sum(r.lines, qty)", _shipment, Rows([.. Enumerable.Repeat<(long?, decimal?, bool?)>((1L, null, null), 9_998)]));
        var over = EvaluateOverPath("sum(r.lines, qty)", _shipment, Rows([.. Enumerable.Repeat<(long?, decimal?, bool?)>((1L, null, null), 9_999)]));

        Assert.Equal(9_998L, within.Value);
        Assert.Equal(ExpressionRuntimeErrorKind.StepBudgetExhausted, over.Error?.Kind);
    }

    [Fact]
    public void An_aggregate_through_a_path_reads_the_rows_of_the_record_the_reference_names()
    {
        var lines = Rows((2L, null, true), (3L, null, false));

        Assert.Equal(2L, EvaluateOverPath("count(r.lines)", _shipment, lines).Value);
        Assert.Equal(5L, EvaluateOverPath("sum(r.lines, qty)", _shipment, lines).Value);
        Assert.Equal(true, EvaluateOverPath("any(r.lines, ok)", _shipment, lines).Value);
    }

    [Fact]
    public void An_aggregate_through_a_null_or_dangling_reference_gives_the_empty_list_result()
    {
        var lines = Rows((2L, null, true));

        Assert.Equal(0L, EvaluateOverPath("count(r.lines)", null, lines).Value);
        Assert.Equal(0L, EvaluateOverPath("sum(r.lines, qty)", null, lines).Value);
        Assert.Equal(false, EvaluateOverPath("any(r.lines, ok)", null, lines).Value);
        Assert.Equal(0L, EvaluateOverPath("count(r.lines)", Guid.Parse("0199a9e5-7c1e-7000-8000-0000000000ff"), lines).Value);
    }

    [Fact]
    public void A_path_to_a_collection_without_a_record_resolver_is_a_bug()
    {
        var parsed = ExpressionParser.Parse("count(r.lines)");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, CollectionPathScope(), ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);

        Assert.Throws<InvalidOperationException>(() =>
            ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([("r", _shipment)])));
    }

    [Fact]
    public void A_path_reads_the_field_of_the_record_each_reference_names()
    {
        Assert.Equal("Binh", EvaluatePath("r.manager.name", _sales).Value);
        Assert.Equal("Sales", EvaluatePath("r.name", _sales).Value);
    }

    [Fact]
    public void A_null_reference_along_a_path_gives_null()
    {
        Assert.Null(EvaluatePath("r.manager.name", null).Value);
        Assert.Null(EvaluatePath("r.manager.name", _support).Value);
        Assert.Equal(true, EvaluatePath("r.manager is null", _support).Value);
    }

    [Fact]
    public void A_reference_that_names_no_record_gives_null()
    {
        Assert.Null(EvaluatePath("r.name", Guid.Parse("0199a9e5-7c1e-7000-8000-0000000000ff")).Value);
    }

    [Fact]
    public void A_path_that_ends_at_a_reference_gives_its_id()
    {
        Assert.Equal(_binh, EvaluatePath("r.manager", _sales).Value);
        Assert.Equal(true, EvaluatePath("r.manager.department == r", _sales).Value);
        Assert.Equal(false, EvaluatePath("r.manager.department == r", _support).Value);
    }

    [Fact]
    public void A_path_without_a_record_resolver_is_a_bug()
    {
        var parsed = ExpressionParser.Parse("r.name");
        var check = ExpressionTypeChecker.Check(parsed.Expression!, PathScope(), ExpressionType.Null);

        Assert.Throws<InvalidOperationException>(() =>
            ExpressionInterpreter.Evaluate(parsed.Expression!, check, Values([("r", _sales)])));
    }

    [Fact]
    public void A_value_of_an_unexpected_type_is_a_bug()
    {
        Assert.Throws<InvalidOperationException>(() => Evaluate("i + 1", ("i", 1)));
    }

    private static Type ClrType(ExpressionTypeKind kind) => kind switch
    {
        ExpressionTypeKind.Text or ExpressionTypeKind.Enum => typeof(string),
        ExpressionTypeKind.Integer => typeof(long),
        ExpressionTypeKind.Decimal => typeof(decimal),
        ExpressionTypeKind.Boolean => typeof(bool),
        ExpressionTypeKind.Date => typeof(DateOnly),
        ExpressionTypeKind.DateTime => typeof(DateTimeOffset),
        ExpressionTypeKind.Reference => typeof(Guid),
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    /// <summary>A balanced sum of <paramref name="leaves"/> ones, with <paramref name="last"/> as the last leaf.</summary>
    private static ExpressionNode Sum(int leaves, ExpressionNode last)
    {
        return Build(0, leaves);

        ExpressionNode Build(int start, int count)
        {
            if (count == 1)
            {
                return start == leaves - 1 ? last : new IntegerLiteral(0, 1);
            }

            var half = count / 2;
            return new BinaryNode(1, BinaryOperator.Add, Build(start, half), Build(start + half, count - half));
        }
    }

    [Fact]
    public void An_item_expression_compares_each_row_with_the_outer_record()
    {
        var rows = Rows((1, null, null), (5, null, null), (7, null, null));

        Assert.Equal(2L, EvaluateOuter("count(lines, qty > outer.i)", rows).Value);
        Assert.Equal(12L, EvaluateOuter("sum(lines, if(qty > outer.i, qty, 0))", rows).Value);
        Assert.Equal(true, EvaluateOuter("any(lines, qty == OUTER.I + 1)", rows).Value);
        Assert.Equal(0L, EvaluateOuter("count(lines, qty > outer.i)", []).Value);
    }

    [Fact]
    public void An_outer_read_costs_one_step_like_a_bare_name()
    {
        var parsed = ExpressionParser.Parse("count(lines, qty > outer.i)");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var items = new ExpressionScope(new Dictionary<string, ExpressionType> { ["qty"] = ExpressionType.Integer });
        var scope = new ExpressionScope(_fields, collections: [new ExpressionCollection("lines", "Line", items)]);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);

        var (result, steps) = ExpressionInterpreter.EvaluateCountingSteps(
            parsed.Expression, checkedType, Values([("lines", Rows((1, null, null), (5, null, null))), ("i", 4L)]));

        Assert.Equal(1L, result.Value);
        // The call, then for each row the comparison, the name and the outer read.
        Assert.Equal(1 + (2 * 3), steps);
    }

    [Theory]
    [InlineData("any(lines, outer.r.name == 'Sales')", true)]
    [InlineData("any(lines, outer.r.name == 'Support')", false)]
    [InlineData("any(lines, outer.r.manager.name == 'Binh')", true)]
    public void An_outer_path_follows_the_references_of_the_outer_record(string text, bool expected)
    {
        Assert.Equal(expected, EvaluateOuter(text, Rows((1, null, null)), _sales).Value);
    }

    [Fact]
    public void An_outer_path_gives_null_when_a_reference_is_null()
    {
        Assert.Equal(0L, EvaluateOuter("count(lines, outer.r.name is not null)", Rows((1, null, null))).Value);
        Assert.Equal(0L, EvaluateOuter("count(lines, outer.r.manager.name is not null)", Rows((1, null, null)), _support).Value);
    }

    [Fact]
    public void An_outer_read_in_a_nested_aggregate_reads_the_top_level_record()
    {
        var items = new ExpressionScope(
            new Dictionary<string, ExpressionType> { ["qty"] = ExpressionType.Integer },
            collections: [new ExpressionCollection("parts", "Part", new ExpressionScope(new Dictionary<string, ExpressionType> { ["weight"] = ExpressionType.Integer }))]);
        var scope = new ExpressionScope(_fields, collections: [new ExpressionCollection("lines", "Line", items)]);
        var parsed = ExpressionParser.Parse("count(lines, any(parts, weight > outer.i))");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        ExpressionValues Line(long weight) => new(new Dictionary<string, object?>
        {
            ["qty"] = 1L,
            ["parts"] = new List<ExpressionValues> { new(new Dictionary<string, object?> { ["weight"] = weight }) },
        });

        var result = ExpressionInterpreter.Evaluate(
            parsed.Expression, checkedType, Values([("lines", new List<ExpressionValues> { Line(3), Line(5), Line(9) }), ("i", 4L)]));

        Assert.Equal(2L, result.Value);
    }

    /// <summary>
    /// The field <c>r</c> of <see cref="_fields"/> names a department with a name and a manager,
    /// and a manager is an employee with a name and a department.
    /// </summary>
    private static ExpressionScope PathScope() => new(
        _fields,
        referenceFields: (entity, field) => (entity.ToLowerInvariant(), field.ToLowerInvariant()) switch
        {
            ("department", "name") => ExpressionType.Text,
            ("department", "manager") => ExpressionType.Reference("Employee"),
            ("employee", "name") => ExpressionType.Text,
            ("employee", "department") => ExpressionType.Reference("department"),
            _ => null,
        });

    /// <summary>
    /// Evaluates <paramref name="text"/> with <c>r</c> set to <paramref name="department"/>, reading
    /// the stored departments and employees in memory.
    /// </summary>
    private static ExpressionEvaluationResult EvaluatePath(string text, Guid? department)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, PathScope(), ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([("r", department)]), Departments);
    }

    /// <summary>The stored departments and employees: Sales is managed by Binh, who works in Sales, and Support has no manager.</summary>
    private static ExpressionValues? Departments(string entity, Guid id) =>
        (entity.ToLowerInvariant(), id) switch
        {
            ("department", var found) when found == _sales => new ExpressionValues(
                new Dictionary<string, object?> { ["name"] = "Sales", ["manager"] = _binh }),
            ("department", var found) when found == _support => new ExpressionValues(
                new Dictionary<string, object?> { ["name"] = "Support", ["manager"] = null }),
            ("employee", var found) when found == _binh => new ExpressionValues(
                new Dictionary<string, object?> { ["name"] = "Binh", ["department"] = _sales }),
            _ => null,
        };

    /// <summary>
    /// Evaluates <paramref name="text"/> over a record with <c>i</c> set to 4, <c>r</c> set to
    /// <paramref name="department"/> and a collection <c>lines</c> of <paramref name="lines"/>, in a scope that resolves paths.
    /// </summary>
    private static ExpressionEvaluationResult EvaluateOuter(string text, IReadOnlyList<ExpressionValues> lines, Guid? department = null)
    {
        var items = new ExpressionScope(new Dictionary<string, ExpressionType>
        {
            ["qty"] = ExpressionType.Integer,
            ["amount"] = ExpressionType.Decimal,
            ["ok"] = ExpressionType.Boolean,
            ["due"] = ExpressionType.Date,
        });
        var scope = new ExpressionScope(
            _fields,
            collections: [new ExpressionCollection("lines", "Line", items)],
            referenceFields: (entity, field) => (entity.ToLowerInvariant(), field.ToLowerInvariant()) switch
            {
                ("department", "name") => ExpressionType.Text,
                ("department", "manager") => ExpressionType.Reference("Employee"),
                ("employee", "name") => ExpressionType.Text,
                _ => null,
            });
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(
            parsed.Expression, checkedType, Values([("lines", lines), ("i", 4L), ("r", department)]), Departments);
    }

    private static ExpressionScope CollectionPathScope() => new(
        new Dictionary<string, ExpressionType> { ["r"] = ExpressionType.Reference("shipment") },
        referenceFields: (_, _) => null,
        referenceCollections: (entity, name) =>
            (entity.ToLowerInvariant(), name.ToLowerInvariant()) is ("shipment", "lines")
                ? new ExpressionCollection("lines", "Line", new ExpressionScope(new Dictionary<string, ExpressionType>
                {
                    ["qty"] = ExpressionType.Integer,
                    ["amount"] = ExpressionType.Decimal,
                    ["ok"] = ExpressionType.Boolean,
                }))
                : null);

    /// <summary>
    /// Evaluates <paramref name="text"/> with <c>r</c> set to <paramref name="shipment"/>. The one
    /// shipment <see cref="_shipment"/> holds <paramref name="lines"/>, and no other id names a record.
    /// </summary>
    private static ExpressionEvaluationResult EvaluateOverPath(string text, Guid? shipment, IReadOnlyList<ExpressionValues> lines)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, CollectionPathScope(), ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([("r", shipment)]), (entity, id) =>
            entity.Equals("shipment", StringComparison.OrdinalIgnoreCase) && id == _shipment
                ? new ExpressionValues(new Dictionary<string, object?> { ["lines"] = lines })
                : null);
    }

    /// <summary>The values in <see cref="_setValues"/>, with <paramref name="overrides"/> replacing some.</summary>
    private static ExpressionValues Values((string Name, object? Value)[] overrides)
    {
        var values = new Dictionary<string, object?>(_setValues);
        foreach (var (name, value) in overrides)
        {
            values[name] = value;
        }

        return new ExpressionValues(values);
    }

    private static ExpressionEvaluationResult Evaluate(string text, params (string Name, object? Value)[] overrides)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, _scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values(overrides));
    }

    /// <summary>A rule whose body is parsed and checked over its parameters and <paramref name="rules"/>.</summary>
    private static ExpressionRule Rule(
        string name, string body, ExpressionType result, IEnumerable<ExpressionRule> rules, params (string Name, ExpressionType Type)[] parameters)
    {
        var parsed = ExpressionParser.Parse(body);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var scope = new ExpressionScope(parameters.ToDictionary(parameter => parameter.Name, parameter => parameter.Type), rules);
        var check = ExpressionTypeChecker.Check(parsed.Expression, scope, result);
        Assert.True(check.Succeeded, check.Diagnostic?.Message);
        return new ExpressionRule(name, [.. parameters.Select(parameter => new ExpressionRuleParameter(parameter.Name, parameter.Type))], result)
        {
            Body = parsed.Expression,
            BodyCheck = check,
        };
    }

    private static ExpressionRule Rule(string name, string body, ExpressionType result, params (string Name, ExpressionType Type)[] parameters) =>
        Rule(name, body, result, [], parameters);

    private static ExpressionEvaluationResult EvaluateWithRules(
        string text, IEnumerable<ExpressionRule> rules, params (string Name, object? Value)[] overrides) =>
        EvaluateWithRulesCountingSteps(text, rules, overrides).Result;

    /// <summary>Evaluates like <see cref="EvaluateWithRules"/> and also gives the steps the interpreter used.</summary>
    private static (ExpressionEvaluationResult Result, int Steps) EvaluateWithRulesCountingSteps(
        string text, IEnumerable<ExpressionRule> rules, params (string Name, object? Value)[] overrides)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, new ExpressionScope(_fields, rules), ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.EvaluateCountingSteps(parsed.Expression, checkedType, Values(overrides));
    }

    /// <summary>Evaluates <paramref name="text"/> over <paramref name="scope"/>, with <paramref name="now"/> as the time of <c>now()</c>.</summary>
    private static ExpressionEvaluationResult EvaluateAt(
        string text, DateTimeOffset now, ExpressionScope scope, ExpressionValues values, TimeZoneInfo? timeZone = null)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, values, now: now, timeZone: timeZone);
    }

    /// <summary>Evaluates <paramref name="text"/> over a record whose collection <c>lines</c> holds <paramref name="lines"/>.</summary>
    private static ExpressionEvaluationResult EvaluateOver(string text, IReadOnlyList<ExpressionValues> lines, DateTimeOffset? now = null)
    {
        var items = new ExpressionScope(new Dictionary<string, ExpressionType>
        {
            ["qty"] = ExpressionType.Integer,
            ["amount"] = ExpressionType.Decimal,
            ["ok"] = ExpressionType.Boolean,
            ["due"] = ExpressionType.Date,
        });
        var scope = new ExpressionScope(_fields, collections: [new ExpressionCollection("lines", "Line", items)]);
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([("lines", lines)]), now: now);
    }

    /// <summary>Evaluates <paramref name="text"/> over a record whose collection <c>software</c>, a references field, holds <paramref name="software"/>.</summary>
    private static ExpressionEvaluationResult EvaluateOverSoftware(string text, IReadOnlyList<ExpressionValues> software)
    {
        var items = new ExpressionScope(new Dictionary<string, ExpressionType> { ["name"] = ExpressionType.Text });
        var scope = new ExpressionScope(_fields, collections: [new ExpressionCollection("software", "Software", items)]);
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, scope, ExpressionType.Null);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values([("software", software)]));
    }

    private static IReadOnlyList<ExpressionValues> Software(params string[] names) =>
        [.. names.Select(name => new ExpressionValues(new Dictionary<string, object?> { ["name"] = name }))];

    private static IReadOnlyList<ExpressionValues> Rows(params (long? Qty, decimal? Amount, bool? Ok)[] rows) =>
        [.. rows.Select(row => Row(row.Qty, row.Amount, row.Ok, null))];

    private static ExpressionValues Row(long? qty, decimal? amount, bool? ok, DateOnly? due) =>
        new(new Dictionary<string, object?> { ["qty"] = qty, ["amount"] = amount, ["ok"] = ok, ["due"] = due });

    [Fact]
    public void Previous_gives_the_stored_value_and_not_the_new_one()
    {
        var result = EvaluatePrevious("previous(i)", new ExpressionValues(new Dictionary<string, object?> { ["i"] = 5L }), ("i", 7L));

        Assert.Equal(5L, result.Value);
        Assert.Equal(false, EvaluatePrevious("previous(i) == i", new ExpressionValues(new Dictionary<string, object?> { ["i"] = 5L }), ("i", 7L)).Value);
        Assert.Equal(true, EvaluatePrevious("previous(i) == i", new ExpressionValues(new Dictionary<string, object?> { ["i"] = 5L }), ("i", 5L)).Value);
    }

    [Fact]
    public void Previous_gives_null_when_no_previous_values_are_given()
    {
        Assert.Null(EvaluatePrevious("previous(i)", null).Value);
        Assert.Equal(true, EvaluatePrevious("previous(i) is null", null).Value);
    }

    [Fact]
    public void Previous_of_a_field_missing_from_the_previous_values_is_a_bug_in_the_caller()
    {
        var parsed = ExpressionParser.Parse("previous(i)");
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, _scope, ExpressionType.Null, contract: true);

        Assert.Throws<InvalidOperationException>(() => ExpressionInterpreter.Evaluate(
            parsed.Expression, checkedType, Values([]), previous: new ExpressionValues(new Dictionary<string, object?>())));
    }

    /// <summary>Evaluates <paramref name="text"/> as a contract expression with <paramref name="previous"/> as the stored values.</summary>
    private static ExpressionEvaluationResult EvaluatePrevious(
        string text, ExpressionValues? previous, params (string Name, object? Value)[] overrides)
    {
        var parsed = ExpressionParser.Parse(text);
        Assert.True(parsed.Succeeded, parsed.Diagnostic?.Message);
        var checkedType = ExpressionTypeChecker.Check(parsed.Expression, _scope, ExpressionType.Null, contract: true);
        Assert.True(checkedType.Succeeded, checkedType.Diagnostic?.Message);
        return ExpressionInterpreter.Evaluate(parsed.Expression, checkedType, Values(overrides), previous: previous);
    }

    private static ExpressionRuntimeError EvaluateFails(string text, params (string Name, object? Value)[] overrides)
    {
        var result = Evaluate(text, overrides);
        Assert.False(result.Succeeded, $"Expected a run-time error for '{text}', got {result.Value}.");
        return result.Error;
    }
}
