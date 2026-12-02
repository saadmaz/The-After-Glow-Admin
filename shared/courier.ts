/**
 * Courier CSV exports. Templates are configurable in Settings → Delivery (stored in
 * settings/private). The defaults below are a starting point — confirm each courier's current bulk
 * upload format with your account manager and adjust the columns. No live courier API is integrated.
 */

export const COURIER_FIELDS = {
  orderNumber: "Order reference",
  recipientName: "Recipient name",
  recipientPhone: "Recipient phone",
  address: "Delivery address",
  city: "City",
  district: "District",
  codAmount: "COD amount",
  itemCount: "Item count",
  itemsSummary: "Items summary",
  deliveryInstructions: "Delivery instructions",
  orderDate: "Order date",
  blank: "(blank column)",
} as const;

export type CourierField = keyof typeof COURIER_FIELDS;

export type CourierTemplate = {
  id: string;
  name: string;
  columns: { header: string; field: CourierField }[];
};

export const DEFAULT_COURIER_TEMPLATES: CourierTemplate[] = [
  "pronto",
  "prompt",
  "domex",
  "fardar",
].map((id) => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  columns: [
    { header: "Order No", field: "orderNumber" },
    { header: "Receiver Name", field: "recipientName" },
    { header: "Receiver Phone", field: "recipientPhone" },
    { header: "Address", field: "address" },
    { header: "City", field: "city" },
    { header: "District", field: "district" },
    { header: "COD Amount", field: "codAmount" },
    { header: "No of Items", field: "itemCount" },
    { header: "Description", field: "itemsSummary" },
    { header: "Remarks", field: "deliveryInstructions" },
  ],
}));

export type CourierOrderRow = Record<Exclude<CourierField, "blank">, string | number>;

/** Neutralises spreadsheet formula injection while leaving phone numbers like +9477… intact. */
function guardCell(value: string): string {
  if (/^[=@\t\r]/.test(value) || /^[+-][^\d\s]/.test(value)) return `'${value}`;
  return value;
}

export function csvCell(value: unknown): string {
  const s = guardCell(value == null ? "" : String(value));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function courierCsv(template: CourierTemplate, rows: CourierOrderRow[]): string {
  return toCsv(
    template.columns.map((c) => c.header),
    rows.map((r) => template.columns.map((c) => (c.field === "blank" ? "" : r[c.field]))),
  );
}
