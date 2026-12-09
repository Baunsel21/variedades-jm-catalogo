function replaceExactly(source, before, after, label) {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Private Sandbox variant patch ${label}: expected exactly one source anchor, found ${occurrences}`);
  }
  return source.replace(before, after);
}

export function patchPrivateSandboxAdminVariants(source) {
  let html = String(source);

  html = replaceExactly(
    html,
    "function variantKey(color,size){return normalizeVariantText(color)+'||'+normalizeVariantText(size)}",
    "function variantKey(color,size){const colorKey=normalizeVariantText(color);return (colorKey==='sin color'?'':colorKey)+'||'+normalizeVariantText(size)}",
    'legacy uncolored canonical key'
  );

  html = replaceExactly(
    html,
    "function hiddenAdminVariantsWithData(memory,current){const visible=new Set(parseVariants(current).map(v=>variantKey(v.color,v.size)));return parseVariants(memory).filter(v=>!visible.has(variantKey(v.color,v.size))&&adminVariantHasProtectedData(v))}",
    "function hiddenAdminVariantsWithData(memory,current){const visible=new Set(parseVariants(current).map(v=>variantKey(v.color,v.size))),visibleUncoloredSizes=new Set(parseVariants(current).filter(v=>!String(v.color||'').trim()||normalizeAdminColorName(v.color)==='sin color').map(v=>normalizeVariantText(v.size)));return parseVariants(memory).filter(v=>{const key=variantKey(v.color,v.size),sameUncolored=!String(v.color||'').trim()||normalizeAdminColorName(v.color)==='sin color';return !visible.has(key)&&!(sameUncolored&&visibleUncoloredSizes.has(normalizeVariantText(v.size)))&&adminVariantHasProtectedData(v)})}",
    'legacy uncolored visibility'
  );
  html = replaceExactly(
    html,
    "function adminVariantKeyCollisions(list){const seen=new Set(),duplicates=new Set();for(const v of parseVariants(list)){const key=variantKey(v.color,v.size);if(seen.has(key))duplicates.add(key);else seen.add(key)}return [...duplicates]}",
    "function adminVariantKeyCollisions(list){const seen=new Set(),duplicates=new Set();for(const v of parseVariants(list)){const uncolored=!String(v.color||'').trim()||normalizeAdminColorName(v.color)==='sin color',key=variantKey(uncolored?'':v.color,v.size);if(seen.has(key))duplicates.add(key);else seen.add(key)}return [...duplicates]}",
    'legacy uncolored key collision'
  );

  const reassignmentFunction = `function reassignHiddenAdminVariants(){
 if(variantEditorCollisionError){alert(variantEditorCollisionError);return false}
 variantDraft=collectVariantDraft();
 if(variantEditorCollisionError)return false;
 const activeRows=[...document.querySelectorAll('#variantEditorRows .variantAdminStock')].map(input=>({color:String(input.dataset.varColor||''),size:String(input.dataset.varSize||''),stock:Math.max(0,Number(input.value)||0)}));
 const activeKeys=new Set(activeRows.map(v=>variantKey(v.color,v.size)));
 const source=parseVariants(variantMemory.length?variantMemory:variantDraft);
 const hidden=source.filter(v=>!activeKeys.has(variantKey(v.color,v.size))&&adminVariantHasProtectedData(v));
 if(!hidden.length){alert('No hay variantes ocultas con stock, fotos o HEX pendientes de asignar.');return false}
 if(!activeRows.length){alert('Primero define los colores y tallas de destino. No se modificó el inventario.');return false}
 const moves=[],plannedPhotoByTarget=new Map();
 for(const item of hidden){
  const options=activeRows.filter(target=>variantKey(target.color,target.size)!==variantKey(item.color,item.size));
  if(!options.length){alert('No hay combinaciones activas disponibles para reasignar '+(item.color||'sin color')+' / '+(item.size||'sin talla')+'. No se modificó nada.');return false}
  const choices=options.map((target,index)=>{const existing=source.find(v=>variantKey(v.color,v.size)===variantKey(target.color,target.size));return (index+1)+'. '+(target.color||'Sin color')+' / '+(target.size||'Sin talla')+' (stock actual: '+(existing?.stock||target.stock||0)+')'}).join('\\n');
  const answer=prompt('La variante '+(item.color||'Sin color')+' / '+(item.size||'Sin talla')+' conserva stock '+(Number(item.stock)||0)+(item.image_path?' y una fotografía':'')+'. ¿A qué combinación activa deseas trasladarla?\\n\\n'+choices,'1');
  if(answer===null||!String(answer).trim()){alert('Reasignación cancelada. No se modificó el inventario.');return false}
  const choice=Number(answer)-1;
  if(!Number.isInteger(choice)||!options[choice]){alert('Reasignación cancelada. No se modificó el inventario.');return false}
  const target=options[choice],existing=source.find(v=>variantKey(v.color,v.size)===variantKey(target.color,target.size));
  const targetKey=variantKey(target.color,target.size),plannedPhoto=plannedPhotoByTarget.get(targetKey)||existing?.image_path||'';
  if(plannedPhoto&&item.image_path&&plannedPhoto!==item.image_path){alert('La combinación de destino ya tiene otra fotografía o más de una variante de origen trae fotos distintas. Asigna cada foto manualmente antes de trasladar el stock; no se modificó nada.');return false}
  if(item.image_path)plannedPhotoByTarget.set(targetKey,item.image_path);
  moves.push({from:item,to:target,existing});
 }
 const summary=moves.map(move=>(move.from.color||'Sin color')+' / '+(move.from.size||'Sin talla')+' → '+(move.to.color||'Sin color')+' / '+(move.to.size||'Sin talla')+' · '+(Number(move.from.stock)||0)+' unidades').join('\\n');
 if(!confirm('Se conservará todo el stock y las fotos compatibles. Si el destino ya tiene unidades, se sumarán.\\n\\n'+summary+'\\n\\n¿Confirmas estas reasignaciones?'))return false;
 const next=new Map(source.map(v=>[variantKey(v.color,v.size),{...v}]));
 for(const move of moves){
  const fromKey=variantKey(move.from.color,move.from.size),toKey=variantKey(move.to.color,move.to.size);
  const from=next.get(fromKey),to=next.get(toKey)||{color:move.to.color,size:move.to.size,stock:0,image_path:''};
  to.stock=Math.max(0,Number(to.stock)||0)+Math.max(0,Number(from?.stock)||0);
  if(!to.image_path)to.image_path=from?.image_path||'';
  if(!normalizeVariantHex(to.color_hex)&&normalizeVariantText(to.color)===normalizeVariantText(from?.color)){const hex=normalizeVariantHex(from?.color_hex);if(hex)to.color_hex=hex}
  next.set(toKey,to);next.delete(fromKey);
 }
 const result=[...next.values()];
 if(adminVariantKeyCollisions(result).length){alert('La reasignación produciría combinaciones duplicadas. No se modificó nada.');return false}
 variantMemory=result;variantDraft=result;renderVariantEditor(result);variantDraft=collectVariantDraft();updateAdminVariantTotal();toast('Variantes reasignadas; el stock y las fotos compatibles se conservaron.');return true;
}`;

  html = replaceExactly(
    html,
    'function renderVariantEditor(existing=variantDraft){',
    `${reassignmentFunction}\nfunction renderVariantEditor(existing=variantDraft){`,
    'safe variant reassignment action'
  );
  html = replaceExactly(
    html,
    '\trows.innerHTML=`<div class="variantAdminTable">',
    '\tconst hiddenProtected=hiddenAdminVariantsWithData(prior,displayGrid),reassignAction=hiddenProtected.length?\'<div class="variantCollisionWarning" role="status"><strong>\'+hiddenProtected.length+\' variante(s) fuera de las opciones actuales conservan stock, fotos o HEX.</strong><p>Reasigna sus datos a una combinación activa para poder guardar sin perder inventario.</p><button type="button" class="action" onclick="reassignHiddenAdminVariants()">Reasignar variantes y conservar stock</button></div>\':\'\';\n\trows.innerHTML=reassignAction+`<div class="variantAdminTable">',
    'visible safe reassignment affordance'
  );
  html = replaceExactly(
    html,
    'const key=variantKey(v.color,v.size),old=memory.get(key);',
    "const key=variantKey(v.color,v.size),old=memory.get(key)||(!String(v.color||'').trim()?memory.get(variantKey('Sin color',v.size)):null);\n   if(!String(v.color||'').trim())memory.delete(variantKey('Sin color',v.size));",
    'legacy uncolored row migration'
  );
  html = replaceExactly(
    html,
    'if(hiddenStock){alert(`No se guardó: la variante ${hiddenStock.color||\'sin color\'} / ${hiddenStock.size||\'sin talla\'} aún tiene stock. Restablece esa talla/color o lleva su stock a cero primero.`);return false}',
    'if(hiddenStock){alert(`No se guardó: la variante ${hiddenStock.color||\'sin color\'} / ${hiddenStock.size||\'sin talla\'} aún tiene stock. En el editor de variantes usa “Reasignar variantes y conservar stock” para trasladarlo a una combinación activa. Si realmente vas a retirar esa variante, primero verifica y ajusta su inventario.`);return false}',
    'stock preservation guidance'
  );
  return html;
}
