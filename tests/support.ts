export async function mkdir(path: string): Promise<void> {
  await Bun.spawn(["mkdir", "-p", path]).exited;
}

export async function rm(path: string): Promise<void> {
  await Bun.spawn(["rm", "-rf", path]).exited;
}

export async function exists(path: string): Promise<boolean> {
  return Bun.file(path).exists();
}

export async function readText(path: string): Promise<string> {
  return Bun.file(path).text();
}

export function tempHome(name: string): string {
  return `${import.meta.dir}/tmp-${name}-${crypto.randomUUID()}`;
}
