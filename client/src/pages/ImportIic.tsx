import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Upload } from "lucide-react";

const API_BASE = "__PORT_5000__".startsWith("__") ? "" : "__PORT_5000__";

type Row = {
  sourceKey: string; name: string; action: "create" | "update"; matchedBy: string | null; companyId: number | null;
  statusChange: string | null; fieldsFilled: string[]; contact: string; scoreDimensions: number; consentIiv: boolean;
};
type Result = {
  ok: boolean; mode: string; batch: string | null; competition: { eventCode: string; name: string; year: number };
  summary: { create: number; update: number; contactsToAdd: number; withoutIivConsent: number }; rows: Row[];
};

async function post(body: unknown, mode: "dry-run" | "apply"): Promise<Result> {
  const res = await fetch(`${API_BASE}/api/import/iic?mode=${mode}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error([json.message, ...(json.errors || [])].filter(Boolean).join(". ") || `Import failed (${res.status})`);
  return json;
}

export default function ImportIicPage() {
  const { toast } = useToast();
  const [file, setFile] = useState<unknown>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Result | null>(null);
  const [applied, setApplied] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setPreview(null);
    setApplied(null);
    if (!f) return;
    setFileName(f.name);
    try {
      const parsed = JSON.parse(await f.text());
      setFile(parsed);
      setBusy(true);
      setPreview(await post(parsed, "dry-run"));
    } catch (err: any) {
      setFile(null);
      toast({ title: "Could not read that file", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const apply = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await post(file, "apply");
      setApplied(r);
      setPreview(null);
      queryClient.invalidateQueries();
      toast({ title: `Imported ${r.summary.create + r.summary.update} entries` });
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const shown = applied || preview;
  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-4 max-w-6xl">
      <div>
        <h1 className="text-xl font-semibold">Import from the IIC portal</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Upload the "Export for IV (JSON)" file from an IIC event's Results tab. You get a preview first; nothing changes until you press Apply.
          Existing company text is never overwritten. Judge scores arrive as averages under the IIC lens. Re-importing the same file updates, it does not duplicate.
        </p>
      </div>

      <Card>
        <CardContent className="p-4 flex items-center gap-3">
          <label className="inline-flex">
            <input type="file" accept="application/json,.json" className="hidden" onChange={onFile} data-testid="input-iic-file" />
            <span className="inline-flex items-center gap-2 border rounded-md px-3 py-2 text-sm cursor-pointer hover:bg-muted">
              <Upload size={16} />Choose export file
            </span>
          </label>
          <span className="text-sm text-muted-foreground">{fileName || "No file chosen"}</span>
          {busy && <span className="text-sm text-muted-foreground">Working…</span>}
        </CardContent>
      </Card>

      {shown && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              {applied ? "Imported" : "Preview"}: {shown.competition.name} ({shown.competition.year})
              {applied && <Badge variant="secondary">batch {applied.batch}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-4 text-sm">
              <span><strong>{shown.summary.create}</strong> new companies</span>
              <span><strong>{shown.summary.update}</strong> existing companies updated</span>
              <span><strong>{shown.summary.contactsToAdd}</strong> contacts to add</span>
              <span className="text-amber-700"><strong>{shown.summary.withoutIivConsent}</strong> entries did not tick the IIV follow-up box</span>
            </div>
            {shown.summary.withoutIivConsent > 0 && (
              <p className="text-xs text-muted-foreground">
                All entries are imported for the record. Check the consent column before contacting a company about IIV.
              </p>
            )}
            {preview && (
              <Button onClick={apply} disabled={busy} data-testid="button-apply-import">Apply import</Button>
            )}
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Company</TableHead>
                    <TableHead className="text-xs">Action</TableHead>
                    <TableHead className="text-xs">Matched by</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Fields filled</TableHead>
                    <TableHead className="text-xs">Contact</TableHead>
                    <TableHead className="text-xs text-right">Scores</TableHead>
                    <TableHead className="text-xs">IIV consent</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.rows.map((r) => (
                    <TableRow key={r.sourceKey}>
                      <TableCell className="text-sm font-medium">{r.name}</TableCell>
                      <TableCell><Badge variant={r.action === "create" ? "default" : "secondary"} className="text-xs">{r.action === "create" ? "New" : "Update"}</Badge></TableCell>
                      <TableCell className="text-xs">{r.matchedBy || "—"}</TableCell>
                      <TableCell className="text-xs">{r.statusChange || "unchanged"}</TableCell>
                      <TableCell className="text-xs">{r.fieldsFilled.join(", ").replace(/_/g, " ") || "—"}</TableCell>
                      <TableCell className="text-xs">{r.contact}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums">{r.scoreDimensions}</TableCell>
                      <TableCell className="text-xs">{r.consentIiv ? "Yes" : "No"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
