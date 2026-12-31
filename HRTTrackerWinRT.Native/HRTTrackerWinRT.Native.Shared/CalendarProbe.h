#pragma once

namespace HRTTrackerWinRT_Native
{
	public ref class CalendarProbe sealed
	{
	public:
		CalendarProbe();
		bool IsLeapYear(int year);
		Platform::String^ GetImplementationName();
	};
}
