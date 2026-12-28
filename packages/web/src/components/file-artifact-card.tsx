import { formatFileSize } from "@open-inspect/shared/generated-files";
import { DownloadIcon, FileIcon } from "@/components/ui/icons";
import { buildSessionFileUrl } from "@/lib/media";
import type { Artifact } from "@/types/session";

interface FileArtifactCardProps {
  sessionId: string;
  artifactId: string;
  metadata?: Artifact["metadata"];
}

/** A file the agent uploaded for the user; the whole card downloads it. */
export function FileArtifactCard({ sessionId, artifactId, metadata }: FileArtifactCardProps) {
  const filename = metadata?.filename ?? "File";
  const details = [
    metadata?.sizeBytes === undefined ? null : formatFileSize(metadata.sizeBytes),
    metadata?.caption,
  ].filter(Boolean);

  return (
    <a
      href={buildSessionFileUrl(sessionId, artifactId)}
      aria-label={`Download ${filename}`}
      className="flex min-w-0 items-center gap-3 rounded-lg border border-border-muted bg-card p-3 text-left transition-colors hover:bg-muted"
    >
      <FileIcon className="h-5 w-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground" title={filename}>
          {filename}
        </span>
        {details.length > 0 && (
          <span className="line-clamp-2 text-xs text-muted-foreground">{details.join(" · ")}</span>
        )}
      </span>
      <DownloadIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
    </a>
  );
}
