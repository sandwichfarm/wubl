import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
export function assets(folder) {
  function walk(dir){
    return readdirSync(dir,{withFileTypes:true}).flatMap(f=>{
      const path=join(dir,f.name);
      if(f.isDirectory())return walk(path).map(([name,h])=>[f.name+'/'+name,h]);
      return [[f.name,digest(path)]];
    });
  }
  return createHash('sha256').update(JSON.stringify(walk(folder).sort())).digest('hex');
}
