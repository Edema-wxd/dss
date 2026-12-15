import { currentUser } from "@/lib/desk/auth";
import { canUse } from "@/lib/hq/access";
import { MAX_FILE, filesOn, fileUrl, putFile } from "@/lib/hq/storage";

// One picture for a blog post (cover or image block). Blog pictures end up on the public website,
// so the editor keeps the public link rather than a key that needs signing in to open.

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || !canUse(user.roles, "blog")) return Response.json({ error: "Not allowed" }, { status: 403 });
  if (!filesOn()) return Response.json({ error: "Picture uploads aren't set up yet (UploadThing)." }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No picture came through." }, { status: 400 });
  if (file.size > MAX_FILE) return Response.json({ error: `${file.name} is over 4 MB. Save it as WebP or a smaller JPEG.` }, { status: 413 });
  if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) return Response.json({ error: `${file.name}: use a PNG, JPEG, GIF or WebP picture.` }, { status: 415 });
  const key = await putFile(new Uint8Array(await file.arrayBuffer()), file.name.slice(0, 200), file.type);
  return Response.json({ url: fileUrl(key) });
}
