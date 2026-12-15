# The customer's own copy of the package digit-sums, see docs/testing.md#smoke-test-fixtures. The customer builds it and runs it
# in a runner of its own network, see docs/reference/package-runners.md#customer-hosted-runners.


def digitSum(input, context):
    return {"sum": sum(int(character) for character in input["number"])}
