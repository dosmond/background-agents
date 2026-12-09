import { APP_ICON_URL, APP_NAME } from "@/lib/site-config";

/** The Danstack mark, used unless a deployment sets its own icon. */
const DEFAULT_APP_ICON_URL = "/branding/danstack.svg";

interface AppIconProps {
  className?: string;
}

export function AppIcon({ className }: AppIconProps) {
  return (
    <img
      src={APP_ICON_URL || DEFAULT_APP_ICON_URL}
      alt={`${APP_NAME} logo`}
      className={className}
    />
  );
}
