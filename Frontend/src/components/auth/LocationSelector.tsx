import { useMemo } from "react";
import { COUNTRIES, RWANDA_PROVINCE_NAMES, districtsFor, isStructuredCountry, type UserLocationValue } from "@/lib/locations";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface LocationSelectorProps {
  value: UserLocationValue;
  onChange: (value: UserLocationValue) => void;
  /** Marks country as required (registration) vs optional (settings). */
  required?: boolean;
  disabled?: boolean;
  idPrefix?: string;
}

/**
 * Module 1 — dependent geographic selectors for the user's location.
 * Rwanda uses province → district dropdowns; other countries use free-text
 * province/state + city. No GPS, no device permissions — declared geography
 * only, with a short "why we ask" note.
 */
export function LocationSelector({ value, onChange, required = false, disabled = false, idPrefix = "location" }: LocationSelectorProps) {
  const structured = isStructuredCountry(value.country);
  const districts = useMemo(() => districtsFor(value.country, value.province), [value.country, value.province]);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-country`}>Country {required && <span className="text-danger">*</span>}</Label>
          <Select
            value={value.country || ""}
            disabled={disabled}
            onValueChange={(code) =>
              onChange({ ...value, country: code, province: "", district: "", sector: "", city: "" })
            }
          >
            <SelectTrigger id={`${idPrefix}-country`} className="w-full">
              <SelectValue placeholder="Select country" />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {COUNTRIES.map((c) => (
                <SelectItem key={c.code} value={c.code}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {structured ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-province`}>Province <span className="text-danger">*</span></Label>
            <Select
              value={value.province || ""}
              disabled={disabled}
              onValueChange={(province) => onChange({ ...value, province, district: "" })}
            >
              <SelectTrigger id={`${idPrefix}-province`} className="w-full">
                <SelectValue placeholder="Select province" />
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {RWANDA_PROVINCE_NAMES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-province`}>Province / State {structured ? <span className="text-danger">*</span> : null}</Label>
            <Input
              id={`${idPrefix}-province`}
              disabled={disabled || !value.country}
              value={value.province}
              maxLength={64}
              placeholder="e.g. Nairobi County"
              onChange={(e) => onChange({ ...value, province: e.target.value })}
            />
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {structured ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-district`}>District <span className="text-danger">*</span></Label>
            <Select
              value={value.district || ""}
              disabled={disabled || !value.province}
              onValueChange={(district) => onChange({ ...value, district })}
            >
              <SelectTrigger id={`${idPrefix}-district`} className="w-full">
                <SelectValue placeholder={value.province ? "Select district" : "Select province first"} />
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {districts.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-sector`}>Sector <span className="text-muted-foreground">(optional)</span></Label>
          <Input
            id={`${idPrefix}-sector`}
            disabled={disabled || !value.country}
            value={value.sector}
            maxLength={64}
            placeholder="e.g. Remera"
            onChange={(e) => onChange({ ...value, sector: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-city`}>City / Town <span className="text-muted-foreground">(optional)</span></Label>
          <Input
            id={`${idPrefix}-city`}
            disabled={disabled || !value.country}
            value={value.city}
            maxLength={64}
            placeholder="e.g. Kigali"
            onChange={(e) => onChange({ ...value, city: e.target.value })}
          />
        </div>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        We use this to tailor advertising and creator programs to your region. We never track your
        GPS position, and your exact location is never shown publicly.
      </p>
    </div>
  );
}
