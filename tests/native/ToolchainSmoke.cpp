// A header-free compile probe: /c produces an object without adding dependencies.
int LeapYearToolchainProbe(int year)
{
    return year % 400 == 0 || (year % 4 == 0 && year % 100 != 0);
}
