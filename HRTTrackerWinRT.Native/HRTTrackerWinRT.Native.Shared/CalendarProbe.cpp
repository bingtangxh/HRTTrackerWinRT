#include "pch.h"
#include "CalendarProbe.h"

using namespace HRTTrackerWinRT_Native;
using namespace Platform;

CalendarProbe::CalendarProbe()
{
}

bool CalendarProbe::IsLeapYear(int year)
{
	if (year < 1 || year > 9999)
	{
		throw ref new InvalidArgumentException(L"Year must be an integer from 1 to 9999.");
	}
	return year % 400 == 0 || (year % 4 == 0 && year % 100 != 0);
}

String^ CalendarProbe::GetImplementationName()
{
	return L"HRTTrackerWinRT.Native / C++/CX";
}
