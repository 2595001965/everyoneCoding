import ts from 'typescript';
import type { SourceLocation } from '@everyonecode/contracts';
import { bridge } from '@everyonecode/codegen-flutter/bridge';
import type { SourceFile } from './typescript.js';
export async function sourceSpan(files:SourceFile[],source:SourceLocation):Promise<[number,number]|undefined>{
  const f=files.find(f=>f.path===source.path);if(!f)return;
  const exact=/^(?:ast|jsx|dart):([0-9]+):([0-9]+)$/.exec(source.anchor??'');if(exact)return[Number(exact[1]),Number(exact[2])];
  if(f.path.endsWith('.dart')){
    if(source.anchor?.startsWith('EcNode.id=')&&source.symbolId){const r=await bridge({action:'locate',content:f.content,id:source.symbolId});return[Number(r.start),Number(r.end)];}
    if(source.adapter==='flutter-source'&&source.anchor?.startsWith(f.path+':')){const name=source.anchor.slice(f.path.length+1),r=await bridge({action:'structure',content:f.content}),facts=r.facts as {kind:string;label:string;start:number;end:number}[];const matches=facts.filter(x=>x.kind==='module'&&x.label===name);if(matches.length===1)return[matches[0]!.start,matches[0]!.end];}return;
  }
  const path=f.path,ast=ts.createSourceFile(path,f.content,ts.ScriptTarget.Latest,true),spans:[number,number][]=[],counters=new Map<string,number>();
  const string=(n?:ts.Node):string|undefined=>n&&(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n))?n.text:n&&ts.isJsxExpression(n)?string(n.expression):undefined;
  function visit(n:ts.Node){if(ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n)){const open=ts.isJsxElement(n)?n.openingElement:n;let owner='module',p=n.parent;while(p){if((ts.isFunctionDeclaration(p)||ts.isClassDeclaration(p))&&p.name){owner=p.name.text;break;}if(ts.isVariableDeclaration(p)&&ts.isIdentifier(p.name)){owner=p.name.text;break;}p=p.parent;}
    const ordinal=counters.get(owner)??0;counters.set(owner,ordinal+1);const attr=open.attributes.properties.filter(ts.isJsxAttribute).find(a=>a.name.getText(ast)==='data-ec-node'),id=string(attr?.initializer),key=path+':'+owner+':'+(id??ordinal)+':'+open.tagName.getText(ast);
    if(source.anchor===key||id&&source.anchor==='data-ec-node='+id)spans.push([n.getStart(ast),n.end]);}
    ts.forEachChild(n,visit);
  }visit(ast);return spans.length===1?spans[0]:undefined;
}
