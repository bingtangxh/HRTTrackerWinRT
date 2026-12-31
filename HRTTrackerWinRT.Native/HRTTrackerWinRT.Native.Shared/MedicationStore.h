#pragma once

namespace HRTTrackerWinRT_Native
{
    public ref class MedicationStore sealed
    {
    public:
        MedicationStore();
        // A JSON command/result bridge; callers never supply SQL or file paths.
        Windows::Foundation::IAsyncOperation<Platform::String^>^ ExecuteAsync(Platform::String^ request);
    };
}
