#pragma once

namespace HRTTrackerWinRT_Native
{
    public ref class Pharmacokinetics sealed
    {
    public:
        Pharmacokinetics();
        Windows::Foundation::IAsyncOperation<Platform::String^>^ SimulateAsync(Platform::String^ request);
    };
}
