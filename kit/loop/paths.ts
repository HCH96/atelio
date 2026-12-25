// 설정에 적은 경로 규칙과 실제 파일 경로를 비교한다.
// node의 matchesGlob은 점으로 시작하는 파일을 놓쳐서, 보호 경로 검사에 쓰지 않는다.

/** `*`는 폴더 하나 안에서, `**`는 여러 폴더에 걸쳐 맞춘다. Windows처럼 대소문자는 구분하지 않는다. */
function toRegExp(pattern: string): RegExp {
  const source = pattern.split(/(\*\*\/|\*\*|\*)/).map((part) => {
    if (part === '**/') return '(?:.*/)?';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    return part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return new RegExp(`^${source}$`, 'is');
}

export function matchesAny(file: string, patterns: string[]): boolean {
  const path = file.replaceAll('\\', '/').replace(/^\.\//, '');
  return patterns.some((pattern) => toRegExp(pattern).test(path));
}

/** 두 목록이 함께 가리키는 파일. 폴더/**처럼 적은 것도 비교한다. */
export const sharedFiles = (files: string[], others: string[]): string[] => files.filter((file) => (
  matchesAny(file, others) || others.some((other) => matchesAny(other, [file]))
));

/** 프로젝트 폴더 안을 가리키는 `/` 경로가 아니면 이유를 돌려준다. */
export function pathProblem(path: string): string | undefined {
  if (path.includes('\\')) return '\\ 대신 /를 쓴다';
  if (/^(\/|[A-Za-z]:)/.test(path)) return '프로젝트 폴더 기준의 상대 경로로 적는다';
  if (path.split('/').some((part) => part === '..' || part === '.' || part === '')) return '., .., 빈 폴더 이름은 쓸 수 없다. 폴더 전체는 폴더/**로 적는다';
  return undefined;
}
