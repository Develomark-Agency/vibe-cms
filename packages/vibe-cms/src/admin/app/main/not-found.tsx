import { Link } from "../router.tsx";
import { Centered } from "./centered.tsx";

export function NotFound() {
  return (
    <Centered>
      <div className="text-center">
        <h1 className="text-lg font-semibold">Page not found</h1>
        <Link to="/" className="text-sm text-muted-foreground underline">Go to the dashboard</Link>
      </div>
    </Centered>
  );
}
