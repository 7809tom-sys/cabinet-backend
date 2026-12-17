import { useRef, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Download, FileText, Lock, LockOpen, Trash2, Upload } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import {
  AFFILIATE_LIBRARY_SWITCH_LABEL,
  affiliateLibraryToggleNote,
  isAffiliateLibraryDocument,
  libraryVisibilityDescription,
} from "@shared/libraryVisibility";
import { toLibraryDocument, useAffiliateLiteratureAdmin } from "@/lib/libraryAdminProcedures";

const CATEGORIES = ["Internal", "Sales", "Marketing", "Pricing", "Training", "Legal", "General"] as const;
const LITERATURE_FILE_ACCEPT = ".pdf,.docx,.xlsx,.pptx,.txt,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp";

/** Type sent with an upload. A blank browser type is read from an image name; every other blank file stays a PDF, which is what documents already did. */
function literatureFileMime(file: File): string {
  const declared = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (declared === "image/jpg") return "image/jpeg";
  if (declared) return file.type;
  const ext = file.name.split(/[/\\]/).pop()?.split(".").pop()?.trim().toLowerCase() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "application/pdf";
}

function formatBytes(value: number | null) {
  if (!value) return "—";
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AffiliateLiteratureAdmin() {
  const fileRef = useRef<HTMLInputElement>(null);
  const { utils, list, upload: uploadProcedure, update: updateProcedure, remove: removeProcedure, signedFile } =
    useAffiliateLiteratureAdmin();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("Internal");
  const [inAffiliateLibrary, setInAffiliateLibrary] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);

  const items = (list.data ?? []).map(toLibraryDocument);

  const upload = uploadProcedure.useMutation({
    onSuccess: (_result, input) => {
      toast.success(
        input.inAffiliateLibrary
          ? "Added to the internal library and to the affiliate library"
          : "Added to the internal library — admins only",
      );
      utils.affiliateLiterature.adminList.invalidate();
      setTitle("");
      setDescription("");
      setCategory("Internal");
      setInAffiliateLibrary(false);
      setSelectedFile(null);
      if (fileRef.current) fileRef.current.value = "";
    },
    onError: (error) => toast.error(error.message),
  });

  const update = updateProcedure.useMutation({
    onSuccess: (_result, input) => {
      toast.success(
        input.inAffiliateLibrary
          ? "Added to the affiliate library"
          : "Removed from the affiliate library — internal, admins only",
      );
      utils.affiliateLiterature.adminList.invalidate();
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => setPendingId(null),
  });

  const remove = removeProcedure.useMutation({
    onSuccess: () => {
      toast.success("Literature removed");
      utils.affiliateLiterature.adminList.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  function toggleAffiliateLibrary(id: number, checked: boolean) {
    setPendingId(id);
    update.mutate({ id, inAffiliateLibrary: checked });
  }

  /**
   * Open asks the server for a signed link. A literature `url` is a private-bucket
   * path and the storage proxy refuses it, so linking it directly answers 403.
   */
  async function openDocument(item: { id: number; title: string }) {
    setOpeningId(item.id);
    try {
      const file = await signedFile.fetch({ id: item.id });
      window.open(file.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not open ${item.title}.`);
    } finally {
      setOpeningId(null);
    }
  }

  async function handleUpload() {
    if (!selectedFile || !title.trim()) {
      toast.error("Add a title and choose a document first.");
      return;
    }
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read the selected file."));
      reader.readAsDataURL(selectedFile);
    });
    upload.mutate({
      title: title.trim(),
      description: description.trim() || null,
      category,
      filename: selectedFile.name,
      mimeType: literatureFileMime(selectedFile),
      dataBase64,
      inAffiliateLibrary,
    });
  }

  return (
    <div className="space-y-6" data-testid="affiliate-literature-admin">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold"><BookOpen className="h-5 w-5 text-primary" /> Literature Library</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Every document here is internal to the admin team by default. Tick <strong className="font-medium text-foreground">{AFFILIATE_LIBRARY_SWITCH_LABEL}</strong> beside a document to also show it to signed-in affiliates in their portal library; untick it to take it back. This checkbox never puts a document on the public site, and every tick is recorded with your name and the time.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Add literature</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="affiliate-literature-title">Title</Label><Input id="affiliate-literature-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Website Improvement Proposal" /></div>
            <div className="space-y-1.5"><Label htmlFor="affiliate-literature-description">Description</Label><Textarea id="affiliate-literature-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this document is for, and who may read it." rows={4} /></div>
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="affiliate-literature-category">Category</Label><select id="affiliate-literature-category" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={category} onChange={(event) => setCategory(event.target.value as (typeof CATEGORIES)[number])}>{CATEGORIES.map((option) => <option key={option}>{option}</option>)}</select></div>
            <div className="space-y-1.5"><Label htmlFor="affiliate-literature-file">Document or image</Label><Input id="affiliate-literature-file" ref={fileRef} type="file" accept={LITERATURE_FILE_ACCEPT} onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)} /></div>
            <label htmlFor="affiliate-literature-new-affiliate-library" className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm">
              <span>
                <span className="block font-medium">{AFFILIATE_LIBRARY_SWITCH_LABEL}</span>
                <span className="text-xs text-muted-foreground">Off keeps this document admin-only. On shows it to signed-in affiliates. Neither one makes it public.</span>
              </span>
              <Checkbox id="affiliate-literature-new-affiliate-library" checked={inAffiliateLibrary} onCheckedChange={(value) => setInAffiliateLibrary(value === true)} />
            </label>
            <Button type="button" className="gap-2" onClick={handleUpload} disabled={upload.isPending || !selectedFile || !title.trim()}><Upload className="h-4 w-4" />{upload.isPending ? "Uploading…" : "Add to library"}</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Library contents</CardTitle></CardHeader>
        <CardContent>
          {list.isLoading ? <div className="flex justify-center py-8"><Spinner /></div> : !items.length ? (
            <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">No literature has been added yet.</div>
          ) : (
            <div className="divide-y divide-border rounded-md border">
              {items.map((item) => {
                const inAffiliate = isAffiliateLibraryDocument(item);
                const toggleNote = affiliateLibraryToggleNote(item);
                return (
                  <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid={`library-document-${item.id}`}>
                    <FileText className="h-5 w-5 shrink-0 text-primary" />
                    <div className="min-w-[240px] flex-1">
                      <div className="font-medium">{item.title}</div>
                      <div className="text-xs text-muted-foreground">{item.filename} · {formatBytes(item.sizeBytes)} · {item.category}</div>
                      {item.description && <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.description}</div>}
                      {toggleNote && <div className="mt-1 text-xs text-muted-foreground" data-testid={`library-toggle-note-${item.id}`}>{toggleNote}</div>}
                    </div>
                    <Badge variant={inAffiliate ? "default" : "secondary"} className="gap-1" data-testid={`library-visibility-${item.id}`}>
                      {inAffiliate ? <LockOpen className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                      {inAffiliate ? "Affiliate library" : "Internal"}
                    </Badge>
                    <label htmlFor={`library-affiliate-${item.id}`} className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Checkbox
                        id={`library-affiliate-${item.id}`}
                        checked={inAffiliate}
                        disabled={pendingId === item.id}
                        onCheckedChange={(value) => toggleAffiliateLibrary(item.id, value === true)}
                        aria-label={`${AFFILIATE_LIBRARY_SWITCH_LABEL} for ${item.title}`}
                        aria-describedby={`library-visibility-help-${item.id}`}
                      />
                      {AFFILIATE_LIBRARY_SWITCH_LABEL}
                    </label>
                    <span id={`library-visibility-help-${item.id}`} className="sr-only">{libraryVisibilityDescription(item.visibility)}</span>
                    {item.url ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        disabled={openingId === item.id}
                        onClick={() => openDocument(item)}
                        aria-label={`Open ${item.title}`}
                      >
                        <Download className="h-3.5 w-3.5" />{openingId === item.id ? "Opening…" : "Open"}
                      </Button>
                    ) : null}
                    <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => remove.mutate({ id: item.id })} aria-label={`Delete ${item.title}`}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
