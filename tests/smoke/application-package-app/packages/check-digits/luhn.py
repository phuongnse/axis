def check_digit(number):
    """The Luhn check digit of a string of digits: the digit that makes the number with it appended pass the Luhn check."""
    total = 0
    # The check digit goes to the right of the number, so the number's last digit sits next to it and is doubled first.
    for position, character in enumerate(reversed(number)):
        digit = int(character)
        if position % 2 == 0:
            digit *= 2
            if digit > 9:
                digit -= 9
        total += digit
    return (10 - total % 10) % 10
