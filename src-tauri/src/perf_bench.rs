//! Benchmark da seção 4 do plano (Fase 9). Ignorado por padrão.
//!
//! 1. `python tests/perf/gerar_biblioteca.py <pasta> 10000`
//! 2. `$env:LETRA_PERF_DIR="<pasta>"; cargo test --release perf_ -- --ignored --nocapture`
//!
//! Mede indexação inicial, reabertura com índice em cache, busca,
//! ativar/desativar uma fonte e ativar 200 fontes. Usa um banco temporário.

use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::activation::ActivationManager;
use crate::db::Database;
use crate::indexer::Indexer;

fn meta(nome: &str, medido: Duration, limite: Duration) -> bool {
    let ok = medido <= limite;
    println!("{:<38} {:>9.1} ms   meta {:>7} ms   {}", nome, medido.as_secs_f64() * 1000.0, limite.as_millis(), if ok { "OK" } else { "FALHOU" });
    ok
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "benchmark: precisa de LETRA_PERF_DIR com a biblioteca sintética"]
async fn perf_metas_da_secao_4() {
    let pasta = std::env::var("LETRA_PERF_DIR").expect("defina LETRA_PERF_DIR");
    let tmp = tempfile::tempdir().unwrap();
    let db_path = tmp.path().join("perf.db");
    let mut aprovado = true;

    // Indexação inicial
    let db = Arc::new(Database::new(&db_path).await.unwrap());
    db.add_folder(&pasta, false).await.unwrap();
    let indexer = Arc::new(Indexer::new(Arc::clone(&db)));
    let inicio = Instant::now();
    indexer.start_indexing().await.unwrap();
    loop {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if !indexer.get_status().await.running { break; }
    }
    let total = db.library_faces().await.unwrap().len();
    println!("faces indexadas: {total}");
    aprovado &= meta("Indexar a biblioteca (1ª vez)", inicio.elapsed(), Duration::from_secs(30));
    drop(indexer);
    drop(db);

    // Reabrir com índice em cache: abrir o banco e carregar a biblioteca inteira
    let inicio = Instant::now();
    let db = Arc::new(Database::new(&db_path).await.unwrap());
    let faces = db.library_faces().await.unwrap();
    aprovado &= meta("Reabrir com índice em cache", inicio.elapsed(), Duration::from_secs(1));

    // Busca (pior caso entre algumas consultas)
    let mut pior = Duration::ZERO;
    for q in ["aurora", "Bold", "perf 01", "índigo light", "zzz"] {
        let t = Instant::now();
        let _ = db.search_face_ids(q.to_string()).await.unwrap();
        pior = pior.max(t.elapsed());
    }
    aprovado &= meta("Busca (pior de 5 consultas)", pior, Duration::from_millis(50));

    let ativacao = ActivationManager::new();
    let alvo: Vec<(i64, String)> = faces.iter().take(200).map(|f| (f.face.id, f.file_path.clone())).collect();
    // Ativar coleção com 200 fontes. A 1ª vez que o Windows vê um arquivo, o serviço de
    // cache de fontes dele pode levar ~300 ms por arquivo: medida só como informação.
    // A meta vale para a ativação repetida (o caso do dia a dia: coleções do cliente).
    let ids: Vec<i64> = alvo.iter().map(|(id, _)| *id).collect();
    let t = Instant::now();
    ativacao.activate_many(&db, alvo.clone()).await.unwrap();
    let fria = t.elapsed();
    println!("{:<38} {:>9.1} ms   (informativo: 1ª leitura pelo Windows)", "Ativar 200 fontes (1ª vez)", fria.as_secs_f64() * 1000.0);
    ativacao.deactivate_many(&db, ids.clone()).await.unwrap();
    tokio::time::sleep(Duration::from_secs(3)).await;
    let t = Instant::now();
    ativacao.activate_many(&db, alvo.clone()).await.unwrap();
    aprovado &= meta("Ativar 200 fontes", t.elapsed(), Duration::from_secs(2));
    ativacao.deactivate_many(&db, ids).await.unwrap();
    // Espera os outros programas relerem as fontes depois do aviso, como no uso real.
    tokio::time::sleep(Duration::from_secs(3)).await;
    // Ativar e desativar uma fonte (média de 10)
    let mut soma = Duration::ZERO;
    for (id, path) in alvo.iter().skip(100).take(10) {
        let t = Instant::now();
        ativacao.activate_face(&db, *id, path).await.unwrap();
        ativacao.deactivate_face(&db, *id, path).await.unwrap();
        soma += t.elapsed();
    }
    aprovado &= meta("Ativar + desativar 1 fonte (média)", soma / 10, Duration::from_millis(150));

    ativacao.shutdown().await;

    assert!(aprovado, "alguma meta de performance falhou (veja a tabela acima)");
}



/// Indexa uma pasta real (só leitura, banco temporário) e mostra a prévia das tags automáticas.
/// `$env:LETRA_REAL_DIR="G:\..."; cargo test --release perf_pasta_real -- --ignored --nocapture`
#[tokio::test(flavor = "multi_thread")]
#[ignore = "pasta real: precisa de LETRA_REAL_DIR"]
async fn perf_pasta_real() {
    let pasta = std::env::var("LETRA_REAL_DIR").expect("defina LETRA_REAL_DIR");
    let tmp = tempfile::tempdir().unwrap();
    let db = Arc::new(Database::new(&tmp.path().join("real.db")).await.unwrap());
    db.add_folder(&pasta, false).await.unwrap();
    let indexer = Arc::new(Indexer::new(Arc::clone(&db)));
    let inicio = Instant::now();
    indexer.start_indexing().await.unwrap();
    loop {
        tokio::time::sleep(Duration::from_millis(200)).await;
        if !indexer.get_status().await.running { break; }
    }
    let indexacao = inicio.elapsed();
    let faces = db.library_faces().await.unwrap();
    let familias: std::collections::HashSet<_> = faces.iter().map(|f| f.face.family.clone()).collect();
    let status = indexer.get_status().await;
    println!("indexação: {:.1} s · {} faces · {} famílias · {} erros de varredura", indexacao.as_secs_f64(), faces.len(), familias.len(), status.errors.len());
    let mut por_status = std::collections::BTreeMap::<String, usize>::new();
    for f in &faces { *por_status.entry(f.status.clone()).or_default() += 1; }
    println!("arquivos por estado: {por_status:?}");

    let t = Instant::now();
    let pares = crate::autotag::compute(&db).await.unwrap();
    let resumo = crate::autotag::summarize(&pares);
    println!("tags automáticas: {} marcações, {} tags, em {:.1} s", pares.len(), resumo.len(), t.elapsed().as_secs_f64());
    for item in resumo.iter().take(60) { println!("  {:>6}  {:<10} {}", item.count, item.origin, item.name); }
}

/// Só as tags de pasta da pasta real (lista caminhos, não abre fontes).
#[test]
#[ignore = "pasta real: precisa de LETRA_REAL_DIR"]
fn perf_tags_de_pasta_real() {
    let pasta = std::env::var("LETRA_REAL_DIR").expect("defina LETRA_REAL_DIR");
    let mut contagem = std::collections::BTreeMap::<String, usize>::new();
    let mut arquivos = 0;
    for entry in walkdir::WalkDir::new(&pasta).into_iter().flatten() {
        let ext = entry.path().extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        if !matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "otc" | "woff" | "woff2") { continue; }
        arquivos += 1;
        let canon = format!("{}{}", r"\\?\", entry.path().display());
        for tag in crate::autotag::folder_tags(&pasta, &canon) { *contagem.entry(tag).or_default() += 1; }
    }
    let mut lista: Vec<_> = contagem.into_iter().collect();
    lista.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
    println!("{arquivos} arquivos, {} tags de pasta", lista.len());
    for (tag, n) in lista { println!("  {n:>6}  {tag}"); }
}
