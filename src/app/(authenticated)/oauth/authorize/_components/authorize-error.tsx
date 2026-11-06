import { CircleAlert } from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";

export function AuthorizeError({ message }: { message: string }) {
  return (
    <main className="flex min-h-dvh items-start justify-center p-4 pt-12 md:items-center md:pt-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CircleAlert aria-hidden="true" className="text-destructive size-5" />
            Can&apos;t connect this app
          </CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
      </Card>
    </main>
  );
}
