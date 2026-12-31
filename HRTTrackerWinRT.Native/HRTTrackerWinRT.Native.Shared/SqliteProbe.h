#pragma once

namespace HRTTrackerWinRT_Native
{
    public ref class SqliteProbe sealed
    {
    public:
        SqliteProbe();
        Windows::Foundation::IAsyncOperation<Platform::String^>^ RunAsync();
    };
}
