import urllib.request

from luhn import check_digit

# The package's adapter, see docs/testing.md#smoke-test-fixtures. It imports its library from the folder it sits in.


def checkDigit(input, context):
    return {"digit": check_digit(input["number"])}


def reach(input, context):
    # A request of the package's own HTTP client to a host that no url binding declares. urllib reads the proxy variables, so the
    # request goes through the worker's egress proxy, which refuses the host.
    urllib.request.urlopen("https://other.example.test/", timeout=10)
    return {"status": 0}
