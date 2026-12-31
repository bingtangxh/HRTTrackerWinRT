#include "pch.h"
#include "Pharmacokinetics.h"
#include "PKModel.h"
#include <cmath>
#include <string>

using namespace Platform;
using namespace Windows::Data::Json;
using namespace HRTTrackerWinRT_Native;

namespace
{
    void Require(bool condition, const wchar_t* message)
    {
        if (!condition) { throw ref new InvalidArgumentException(ref new String(message)); }
    }

    double Number(JsonObject^ object, String^ key)
    {
        double value = object->GetNamedNumber(key);
        Require(std::isfinite(value), L"Simulation numbers must be finite");
        return value;
    }

    template<typename Enum> Enum Named(String^ value, const wchar_t* const* names, size_t count)
    {
        std::wstring name(value->Data(), value->Length());
        for (size_t i = 0; i < count; ++i) { if (name == names[i]) { return static_cast<Enum>(i); } }
        throw ref new InvalidArgumentException(L"Unknown simulation route or ester");
    }

    HRTPK::Event ParseEvent(JsonObject^ item)
    {
        const wchar_t* routes[] = { L"INJECTION", L"ORAL", L"SUBLINGUAL", L"GEL", L"PATCH_APPLY", L"PATCH_REMOVE", L"ANTIANDROGEN" };
        const wchar_t* esters[] = { L"E2", L"EB", L"EV", L"EC", L"EN" };
        HRTPK::Event event;
        event.route = Named<HRTPK::Route>(item->GetNamedString(L"route"), routes, 7);
        event.ester = Named<HRTPK::Ester>(item->GetNamedString(L"ester"), esters, 5);
        event.timeH = Number(item, L"timeH");
        event.doseMG = Number(item, L"doseMG");
        Require(std::abs(event.timeH) <= 2400000000.0 && event.doseMG >= 0, L"Invalid event date or dose");
        if (item->HasKey(L"extras"))
        {
            auto extras = item->GetNamedObject(L"extras");
            const wchar_t* keys[] = { L"CONCENTRATION_MG_ML", L"AREA_CM2", L"RELEASE_RATE_UG_PER_DAY", L"SUBLINGUAL_THETA", L"SUBLINGUAL_TIER", L"ANTI_ANDROGEN_TYPE" };
            for (auto pair : extras) { Number(extras, pair->Key); }
            for (auto key : keys)
            {
                if (extras->HasKey(ref new String(key)))
                {
                    std::wstring wide(key);
                    event.extras[std::string(wide.begin(), wide.end())] = Number(extras, ref new String(key));
                }
            }
        }
        return event;
    }

    JsonArray^ Values(const std::vector<double>& values)
    {
        auto result = ref new JsonArray();
        for (double value : values)
        {
            Require(std::isfinite(value), L"Simulation produced a non-finite number");
            result->Append(JsonValue::CreateNumberValue(value));
        }
        return result;
    }

    String^ Simulate(String^ request)
    {
        Require(request != nullptr, L"Missing simulation request");
        auto input = JsonObject::Parse(request);
        double weight = Number(input, L"bodyWeightKG");
        Require(weight > 0 && weight <= 300, L"Body weight must be between 0 and 300 kg");
        double stepsValue = input->HasKey(L"numberOfSteps") ? Number(input, L"numberOfSteps") : 1000;
        Require(stepsValue >= 2 && stepsValue <= 100000 && std::floor(stepsValue) == stepsValue, L"Simulation needs 2 to 100000 sample points");
        int steps = static_cast<int>(stepsValue);
        auto items = input->GetNamedArray(L"events");
        Require(items->Size <= 10000 && static_cast<double>(items->Size) * steps <= 25000000, L"Simulation request is too large");
        std::vector<HRTPK::Event> events;
        events.reserve(items->Size);
        for (auto item : items) { events.push_back(ParseEvent(item->GetObject())); }
        bool hasStart = input->HasKey(L"startTimeH"), hasEnd = input->HasKey(L"endTimeH");
        Require(hasStart == hasEnd, L"Specify both startTimeH and endTimeH, or omit both");
        HRTPK::Result simulation;
        if (hasStart)
        {
            double start = Number(input, L"startTimeH"), end = Number(input, L"endTimeH");
            Require(std::abs(start) <= 2400000000.0 && std::abs(end) <= 2400000000.0, L"Simulation date is outside supported range");
            simulation = HRTPK::Simulate(events, weight, start, end, steps);
        }
        else { simulation = HRTPK::SimulateAuto(events, weight, steps); }
        Require(std::isfinite(simulation.auc), L"Simulation AUC is not finite");
        auto data = ref new JsonObject();
        data->Insert(L"timeH", Values(simulation.timeH));
        data->Insert(L"concPGmL", Values(simulation.concPGmL));
        data->Insert(L"auc", JsonValue::CreateNumberValue(simulation.auc));
        if (input->HasKey(L"sampleHours"))
        {
            auto hours = input->GetNamedArray(L"sampleHours");
            Require(hours->Size <= 100000, L"Too many interpolation samples");
            auto samples = ref new JsonArray();
            for (auto item : hours)
            {
                double hour = item->GetNumber(), value = 0;
                Require(std::isfinite(hour), L"Interpolation hours must be finite");
                if (simulation.Concentration(hour, value)) { samples->Append(JsonValue::CreateNumberValue(value)); }
                else { samples->Append(JsonValue::Parse(L"null")); }
            }
            data->Insert(L"samples", samples);
        }
        auto result = ref new JsonObject();
        result->Insert(L"ok", JsonValue::CreateBooleanValue(true));
        result->Insert(L"data", data);
        return result->Stringify();
    }
}

Pharmacokinetics::Pharmacokinetics() {}

Windows::Foundation::IAsyncOperation<String^>^ Pharmacokinetics::SimulateAsync(String^ request)
{
    return concurrency::create_async([request]() -> String^
    {
        auto errorResult = ref new JsonObject();
        try { return Simulate(request); }
        catch (Exception^ error)
        {
            errorResult->Insert(L"error", JsonValue::CreateStringValue(error->Message));
            errorResult->Insert(L"hresult", JsonValue::CreateNumberValue(error->HResult));
        }
        catch (const std::exception& error)
        {
            std::string message(error.what());
            std::wstring wide(message.begin(), message.end());
            errorResult->Insert(L"error", JsonValue::CreateStringValue(ref new String(wide.c_str())));
        }
        errorResult->Insert(L"ok", JsonValue::CreateBooleanValue(false));
        return errorResult->Stringify();
    });
}
