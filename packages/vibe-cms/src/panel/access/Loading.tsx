import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { Delayed } from "../../admin/app/delayed.tsx";

export function Loading() {
  return <Delayed><div className="flex justify-center p-12"><Spinner /></div></Delayed>;
}
