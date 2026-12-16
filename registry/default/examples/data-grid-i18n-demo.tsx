"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
  type DeepPartialLabels,
  type GridDirection,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridToolbar, DataGridSearch } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { generateDemoRows, type DemoRow } from "./demo-data";

type Locale = "en" | "de" | "ar";

type Translation = {
  name: string;
  dir: GridDirection;
  locale: string;
  values: {
    columns: { name: string; email: string; role: string; age: string };
    hint: string;
    /** Partial overrides only — deep merge fills every other string from DEFAULT_LABELS. */
    labels: DeepPartialLabels;
  };
};

const TRANSLATIONS: Record<Locale, Translation> = {
  en: {
    name: "English",
    dir: "ltr",
    locale: "en-US",
    values: {
      columns: { name: "Name", email: "Email", role: "Role", age: "Age" },
      hint: "Pick a language — direction follows it.",
      labels: {},
    },
  },
  de: {
    name: "Deutsch",
    dir: "ltr",
    locale: "de-DE",
    values: {
      columns: { name: "Name", email: "E-Mail", role: "Rolle", age: "Alter" },
      hint: "Sprache wählen — die Richtung folgt.",
      labels: {
        toolbar: { toolbarAriaLabel: "Tabellen-Werkzeugleiste", searchPlaceholder: "Suchen…", searchAriaLabel: "Tabelle durchsuchen", searchPreviousMatch: "Vorheriger Treffer", searchNextMatch: "Nächster Treffer" },
        grid: { gridName: "Datentabelle", emptyState: "Keine Zeilen", loading: "Wird geladen…" },
      },
    },
  },
  ar: {
    name: "العربية",
    dir: "rtl",
    locale: "ar-EG",
    values: {
      columns: { name: "الاسم", email: "البريد الإلكتروني", role: "الدور", age: "العمر" },
      hint: "اختر لغة — يتبعها اتجاه التخطيط.",
      labels: {
        toolbar: { toolbarAriaLabel: "شريط أدوات الجدول", searchPlaceholder: "بحث…", searchAriaLabel: "البحث في الجدول", searchPreviousMatch: "التطابق السابق", searchNextMatch: "التطابق التالي" },
        grid: { gridName: "جدول البيانات", emptyState: "لا صفوف", loading: "جارٍ التحميل…" },
      },
    },
  },
};

const LOCALES: readonly Locale[] = ["en", "de", "ar"];

function useTranslation(locale: Locale) {
  return TRANSLATIONS[locale];
}

/**
 * One locale `Select` drives everything: the `labels` prop, this demo's own column headers, and
 * `direction` — read off the locale's own `dir`, the way a real app derives layout direction from
 * its active language rather than from a separate switch.
 */
export default function DataGridI18nDemo(): ReactNode {
  const rows = useMemo(() => generateDemoRows(10), []);
  const [locale, setLocale] = useState<Locale>("en");
  const { dir, values, locale: numberLocale } = useTranslation(locale);

  const columns = useMemo(
    () =>
      defineColumns<DemoRow>()([
        { id: "name", header: values.columns.name, accessorKey: "name", type: "text", width: 100, flex: 1, pin: "start" },
        { id: "email", header: values.columns.email, accessorKey: "email", type: "text", width: 130, flex: 2 },
        { id: "role", header: values.columns.role, accessorKey: "role", type: "text", width: 90, flex: 1 },
        { id: "age", header: values.columns.age, accessorKey: "age", type: "number", options: { format: { maximumFractionDigits: 0 } }, width: 70, flex: 1 },
      ] as const),
    [values],
  );

  return (
    <div className="w-full flex h-[420px] flex-col gap-3" dir={dir}>
      <div className="flex flex-wrap items-center gap-4">
        <Select value={locale} onValueChange={(value) => value !== null && setLocale(value)}>
          <SelectTrigger aria-label="Locale" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCALES.map((value) => (
              <SelectItem key={value} value={value}>
                {TRANSLATIONS[value].name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">{values.hint}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider
          defaultData={rows}
          columns={columns}
          labels={values.labels}
          locale={numberLocale}
        >
          <DataGridToolbar>
            <DataGridSearch />
          </DataGridToolbar>
          <DataGridRoot aria-label="People" className="min-h-0 flex-1 rounded-none border-none" direction={dir}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    </div>
  );
}
