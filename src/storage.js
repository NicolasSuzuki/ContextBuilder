import { preferences, backupVersion, prepareBackupImport, toV2 } from './model.js';
const databaseName = 'context-builder';
export const databaseVersion = 2;

export async function needsStorageUpgrade() {
  if (indexedDB.databases) {
    const databases = await indexedDB.databases();
    return databases.some(db => db.name === databaseName && db.version < databaseVersion);
  }
  return new Promise((resolve,reject) => {
    let fresh = false;
    const request = indexedDB.open(databaseName);
    request.onupgradeneeded = () => {
      fresh = true;
      request.transaction.abort();
    };
    request.onerror = () => {
      if (fresh) resolve(false);
      else reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      const needsUpgrade = db.version < databaseVersion;
      db.close();
      resolve(needsUpgrade);
    };
  });
}

export function openRepository() {
  return new Promise((resolve,reject) => {
    let blocked = false;
    const request = indexedDB.open(databaseName,databaseVersion);
    request.onupgradeneeded = event => {
      if (blocked) {
        request.transaction.abort();
      } else if (event.oldVersion === 0) {
        request.result.createObjectStore('drafts',{keyPath:'id'});
        request.result.createObjectStore('settings');
      }
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(Error('Armazenamento bloqueado por outra aba. Feche as abas antigas depois de preservar suas edições.'));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(repository(db));
    };
  });
}
function repository(db) {
  const stepKey = id => 'stepper:last-step:'+id;
  function run(mode,fn) {
    return new Promise((resolve,reject) => {
      const tx = db.transaction(['drafts','settings'],mode);
      let result;
      let failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? Error('Transação interrompida.'));
      fn(tx.objectStore('drafts'),tx.objectStore('settings'),value => { result = value; },error => {
        failure = error;
        tx.abort();
      });
    });
  }
  function prepareImport(text) {
    const b = prepareBackupImport(text);
    return () => run('readwrite',(drafts,settings,result,abort) => {
      const keys = drafts.getAllKeys();
      keys.onsuccess = () => {
        try {
          const used = new Set(keys.result.map(id => id.toLowerCase()));
          const reserved = new Set([...used,...b.drafts.map(d => d.id.toLowerCase())]);
          const ids = new Map();
          for (const d of b.drafts) {
            let id = d.id;
            if (used.has(id.toLowerCase())) {
              do { id = crypto.randomUUID(); } while (reserved.has(id));
              reserved.add(id);
            }
            ids.set(d.id.toLowerCase(),id);
            drafts.add({...d,id});
          }
          const prefs = {...b.preferences,activeDraftId:ids.get(b.preferences.activeDraftId?.toLowerCase())};
          settings.put(prefs,'preferences');
          result({preferences:prefs,count:b.drafts.length});
        } catch (error) {
          abort(error);
        }
      };
    });
  }
  return {
    read: () => run('readonly',(drafts,settings,result) => {
      const list = drafts.getAll();
      const prefs = settings.get('preferences');
      prefs.onsuccess = () => result({drafts:list.result,preferences:prefs.result ?? {...preferences}});
    }),
    select: prefs => run('readwrite',(_,settings) => settings.put(prefs,'preferences')),
    readStep: id => run('readonly',(_,settings,result) => {
      const lookup = settings.get(stepKey(id));
      lookup.onsuccess = () => result(lookup.result);
    }),
    writeStep: (id,step) => run('readwrite',(drafts,settings) => {
      const lookup = drafts.getKey(id);
      lookup.onsuccess = () => {
        if (lookup.result !== undefined) settings.put(step,stepKey(id));
      };
    }),
    save: (input,expected,prefs) => {
      const draft = toV2(input);
      return run('readwrite',(drafts,settings,result) => {
        const lookup = drafts.get(draft.id);
        lookup.onsuccess = () => {
          const conflict = lookup.result?.revision !== expected;
          const stored = conflict ? {...draft,id:crypto.randomUUID(),title:(draft.title || 'Sem título').slice(0,10000)+' (recuperação)'} : draft;
          drafts.put(stored);
          settings.put({...prefs,activeDraftId:stored.id},'preferences');
          result({stored,conflict});
        };
      });
    },
    remove: draft => run('readwrite',(drafts,settings,result) => {
      const lookup = drafts.get(draft.id);
      const prefs = settings.get('preferences');
      prefs.onsuccess = () => {
        const same = lookup.result?.revision === draft.revision;
        if (same) {
          drafts.delete(draft.id);
          settings.delete(stepKey(draft.id));
          if (prefs.result?.activeDraftId === draft.id) settings.put({...prefs.result,activeDraftId:undefined},'preferences');
        }
        result(same);
      };
    }),
    prepareImport,
    import: text => prepareImport(text)()
  };
}
export const exportBackup = (drafts,prefs) => JSON.stringify({format:'context-builder-backup',schemaVersion:1,
  exportedAt:new Date().toISOString(),drafts,preferences:prefs},null,2);

export function exportV2Backup(drafts,prefs,scope) {
  return JSON.stringify({format:'context-builder-backup',schemaVersion:backupVersion,scope,
    exportedAt:new Date().toISOString(),drafts:drafts.map(toV2),preferences:prefs},null,2);
}
