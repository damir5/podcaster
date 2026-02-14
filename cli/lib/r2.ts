const BUCKET = "podcaster";
const ACCOUNT_ID = "0b456d065e7e7fbf548c1814a63c25fb";

async function run(
  args: string[],
  opts?: { stdin?: string },
): Promise<string> {
  const cmd = new Deno.Command("npx", {
    args: ["wrangler", ...args],
    env: { ...Deno.env.toObject(), CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
    stdout: "piped",
    stderr: "piped",
    stdin: opts?.stdin ? "piped" : "null",
  });
  const proc = cmd.spawn();

  if (opts?.stdin) {
    const writer = proc.stdin.getWriter();
    await writer.write(new TextEncoder().encode(opts.stdin));
    await writer.close();
  }

  const { code, stdout, stderr } = await proc.output();
  const out = new TextDecoder().decode(stdout);
  const err = new TextDecoder().decode(stderr);

  if (code !== 0) {
    throw new Error(`wrangler failed (${code}): ${err || out}`);
  }
  return out;
}

export async function r2Put(key: string, filePath: string): Promise<void> {
  await run(["r2", "object", "put", `${BUCKET}/${key}`, "--file", filePath, "--remote"]);
}

export async function r2PutBody(
  key: string,
  body: string,
  contentType: string,
): Promise<void> {
  await run(
    ["r2", "object", "put", `${BUCKET}/${key}`, "--pipe", "--content-type", contentType, "--remote"],
    { stdin: body },
  );
}

export async function r2Get(key: string): Promise<string> {
  return await run(["r2", "object", "get", `${BUCKET}/${key}`, "--pipe", "--remote"]);
}

export async function r2Delete(key: string): Promise<void> {
  await run(["r2", "object", "delete", `${BUCKET}/${key}`, "--remote"]);
}
