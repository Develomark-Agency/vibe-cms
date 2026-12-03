export function parentOf(path: string): string | null {
  const i = path.lastIndexOf("/");
  return i === -1 ? null : path.slice(0, i);
}

export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function join(parent: string | null, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

export function isInside(path: string | null, folder: string): boolean {
  return path === folder || (path?.startsWith(`${folder}/`) ?? false);
}
