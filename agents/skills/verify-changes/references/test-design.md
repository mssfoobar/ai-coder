# Test design: which cases to write

This file helps choose *which* test cases to write, so they come from a method
and not from imagination. It does not say how to run a test-first loop; follow
the repository's own way of working for that.

Passing tests prove little if they test the wrong cases. These techniques find
the cases that catch real mistakes.

## Equivalence partitioning

Split each input into classes where the system should behave the same way.
Test **one value from each class**: a second value from the same class adds
nothing.

- Partition the valid inputs and the invalid ones. One value from each.
- Example: "quantity 1 to 100". Valid `1..100`: pick `50`. Too low, below `1`:
  pick `0`. Too high, above `100`: pick `101`. Not a number: pick `"x"`.
- Partition by behaviour, not by type. If a discount applies from $50, then
  `$50` and `$49` are in different classes, though both are valid amounts.

## Boundary values

Mistakes gather at edges. For each boundary `b`, test **`b-1`, `b` and `b+1`**,
and the smallest and largest value the input allows. This finds the off-by-one,
the `<` that should be `<=`, and overflow.

- "1 to 100": test `0, 1, 2` and `99, 100, 101`.
- Strings and lists: empty, one item, the maximum length, one over it, exactly
  full.
- Time, pages and money: zero, negative, the point where a value rolls over, the
  last digit of precision.
- Most regressions live here. Test boundaries first on any comparison or limit.

## Decision tables

When the behaviour depends on a combination of conditions, list the
combinations instead of testing one condition at a time. Each column of
conditions is a rule; each rule that can happen becomes one test. Merge the
combinations where a condition does not matter (`–`).

| Signed in? | Has credit? | In stock? | Result |
| --- | --- | --- | --- |
| no | – | – | sent to sign in |
| yes | no | – | payment required |
| yes | yes | no | offered a back-order |
| yes | yes | yes | order placed |

## Also worth a case

- **State changes.** For anything with a life cycle (draft, review, published),
  test the allowed changes and the refused ones.
- **Error paths.** Assert that a failure surfaces (an error thrown or returned),
  not that it disappears.
- **Repeats and concurrency.** A retried request, a double submit, a replay:
  where it matters, test that the second one does no harm.

## How much

You cannot test everything. Spend the effort on limits and comparisons
(boundary values), combinations of conditions (decision tables) and error paths.
Skip extra cases from a class that already has one. When the priorities are not
clear, ask the user.
