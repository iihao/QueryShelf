import Foundation
import Darwin
import NaturalLanguage

struct Card: Decodable { let id: String; let type: String; let title: String; let text: String }
struct Query: Decodable { let id: String; let text: String; let primary: String; let expected: [String] }
struct Dataset: Decodable { let cards: [Card]; let queries: [Query] }
struct Ranked { let id: String; let score: Double }

let args = CommandLine.arguments
let dataPath = args.count > 1 ? args[1] : "dataset.json"
let outputPath = args.count > 2 ? args[2] : "results.md"
var report = ""
func emit(_ s: String = "") { print(s); report += s + "\n" }
func fmt(_ x: Double, _ digits: Int = 3) -> String { String(format: "%.\(digits)f", x) }
func ms(_ seconds: Double) -> String { fmt(seconds * 1000, 1) + " ms" }
func saveReport() { try? report.write(toFile: outputPath, atomically: true, encoding: .utf8) }

let dataset: Dataset
do {
    dataset = try JSONDecoder().decode(Dataset.self, from: Data(contentsOf: URL(fileURLWithPath: dataPath)))
} catch {
    fputs("无法读取数据集 \(dataPath)：\(error)\n", stderr); exit(2)
}

// MARK: Lexical baseline
func terms(_ s: String) -> [String] {
    var out: [String] = [], latin = "", han: [Character] = []
    func flushLatin() {
        guard !latin.isEmpty else { return }
        out.append(latin)
        for part in latin.split(whereSeparator: { $0 == "." || $0 == "_" }) where part.count > 1 { out.append(String(part)) }
        latin = ""
    }
    func flushHan() {
        if han.count == 1 { out.append(String(han[0])) }
        if han.count > 1 { for i in 0..<(han.count - 1) { out.append(String([han[i], han[i + 1]])) } }
        han = []
    }
    for ch in s.lowercased() {
        if ch.isASCII && (ch.isLetter || ch.isNumber || ch == "_" || ch == ".") { flushHan(); latin.append(ch) }
        else if ch.unicodeScalars.contains(where: { (0x4E00...0x9FFF).contains(Int($0.value)) }) { flushLatin(); han.append(ch) }
        else { flushLatin(); flushHan() }
    }
    flushLatin(); flushHan(); return out
}
let docTerms = dataset.cards.map { terms($0.title + " " + $0.title + " " + $0.text) }
var df: [String: Int] = [:]
for doc in docTerms { for t in Set(doc) { df[t, default: 0] += 1 } }
func sparseVector(_ tokens: [String]) -> [String: Double] {
    var counts: [String: Int] = [:]
    for t in tokens { counts[t, default: 0] += 1 }
    var v: [String: Double] = [:], norm = 0.0
    for (t, n) in counts {
        let w = (1 + log(Double(n))) * log(1 + Double(dataset.cards.count) / Double(df[t] ?? dataset.cards.count))
        v[t] = w; norm += w * w
    }
    norm = sqrt(norm); return norm == 0 ? v : v.mapValues { $0 / norm }
}
let docVectors = docTerms.map(sparseVector)
func lexicalRank(_ query: Query) -> [Ranked] {
    let qv = sparseVector(terms(query.text)), lower = query.text.lowercased()
    return dataset.cards.enumerated().map { i, card in
        var score = 0.0
        for (t, w) in qv { score += w * (docVectors[i][t] ?? 0) }
        let shortID = card.id.split(separator: ":").last.map(String.init) ?? card.id
        if lower.contains(shortID) || lower.contains(card.title.lowercased()) { score += 2 }
        return Ranked(id: card.id, score: score)
    }.sorted { $0.score > $1.score }
}

// MARK: Metrics
struct Metrics { var recall1 = 0.0, recall3 = 0.0, recall5 = 0.0, mrr = 0.0, primary1 = 0.0 }
func metrics(_ rankings: [[Ranked]]) -> Metrics {
    var m = Metrics()
    for (query, ranked) in zip(dataset.queries, rankings) {
        var pos: [String: Int] = [:]
        for (i, r) in ranked.enumerated() { pos[r.id] = i + 1 }
        func recall(_ k: Int) -> Double { Double(query.expected.filter { (pos[$0] ?? Int.max) <= k }.count) / Double(query.expected.count) }
        m.recall1 += recall(1); m.recall3 += recall(3); m.recall5 += recall(5)
        if let first = query.expected.compactMap({ pos[$0] }).min() { m.mrr += 1 / Double(first) }
        if ranked.first?.id == query.primary { m.primary1 += 1 }
    }
    let n = Double(dataset.queries.count)
    return Metrics(recall1: m.recall1 / n, recall3: m.recall3 / n, recall5: m.recall5 / n, mrr: m.mrr / n, primary1: m.primary1 / n)
}
func metricLine(_ name: String, _ m: Metrics) -> String {
    "| \(name) | \(fmt(m.recall1)) | \(fmt(m.recall3)) | \(fmt(m.recall5)) | \(fmt(m.mrr)) | \(fmt(m.primary1)) |"
}

emit("# QueryShelf 本地向量化可行性实验 v2（池化方式诊断）")
emit()
emit("- macOS：\(ProcessInfo.processInfo.operatingSystemVersionString)")
emit("- 数据：\(dataset.cards.count) 张合成参考卡片，\(dataset.queries.count) 条需求")
emit("- v1 结果：词法 Recall@5=0.737，本地向量（整卡平均池化）Recall@5=0.123，混合=0.642")
emit("- v2 目的：排除池化方式与卡片文本长度的影响，比较多种向量构造方式")
emit()
let lexical = dataset.queries.map(lexicalRank)

guard #available(macOS 14.0, *), let embedding = NLContextualEmbedding(language: .simplifiedChinese) else {
    emit("## 结论\n简体中文 NLContextualEmbedding 不可用。"); saveReport(); exit(0)
}
emit("## 本地模型")
emit("- modelIdentifier：\(embedding.modelIdentifier)，revision：\(embedding.revision)，dimension：\(embedding.dimension)，maximumSequenceLength：\(embedding.maximumSequenceLength)")
emit("- 支持语言：\(embedding.languages.map { $0.rawValue }.joined(separator: ", "))，资源已在设备上：\(embedding.hasAvailableAssets ? "是" : "否")")
let semaphore = DispatchSemaphore(value: 0)
var assetNote = ""
embedding.requestAssets { result, error in
    assetNote = "requestAssets：\(result)" + (error.map { "，error：\($0.localizedDescription)" } ?? "")
    semaphore.signal()
}
_ = semaphore.wait(timeout: .now() + 300)
emit("- \(assetNote)")
let loadStart = Date()
do { try embedding.load() } catch {
    emit("## 结论\n模型加载失败：\(error.localizedDescription)"); saveReport(); exit(0)
}
emit("- 模型加载耗时：\(ms(Date().timeIntervalSince(loadStart)))")

// Token vectors with special-token flags (empty range = special token such as CLS/SEP).
func tokenVectors(_ text: String) throws -> [(vector: [Double], special: Bool)] {
    let result = try embedding.embeddingResult(for: text, language: .simplifiedChinese)
    var out: [(vector: [Double], special: Bool)] = []
    result.enumerateTokenVectors(in: text.startIndex..<text.endIndex) { vector, range in
        out.append((vector, range.isEmpty)); return true
    }
    return out
}
func normalize(_ v: [Double]) -> [Double] {
    let norm = sqrt(v.reduce(0) { $0 + $1 * $1 })
    return norm > 0 ? v.map { $0 / norm } : v
}
func meanPool(_ tokens: [(vector: [Double], special: Bool)], includeSpecial: Bool) -> [Double] {
    let chosen = tokens.filter { includeSpecial || !$0.special }
    var sum = [Double](repeating: 0, count: embedding.dimension)
    for t in chosen { for i in 0..<min(sum.count, t.vector.count) { sum[i] += t.vector[i] } }
    if !chosen.isEmpty { sum = sum.map { $0 / Double(chosen.count) } }
    return normalize(sum)
}
func firstToken(_ tokens: [(vector: [Double], special: Bool)]) -> [Double] {
    normalize(tokens.first?.vector ?? [Double](repeating: 0, count: embedding.dimension))
}
func shortText(_ card: Card) -> String {
    let first = card.text.split(separator: "。").first.map(String.init) ?? card.text
    return card.title + "。" + first
}

struct Variant { let name: String; let cardVectors: [[Double]]; let queryVectors: [[Double]] }
var variants: [Variant] = []
let embedStart = Date()
do {
    let fullCards = try dataset.cards.map { try tokenVectors($0.title + "。" + $0.text) }
    let fullQueries = try dataset.queries.map { try tokenVectors($0.text) }
    let titleCards = try dataset.cards.map { try tokenVectors($0.title) }
    let shortCards = try dataset.cards.map { try tokenVectors(shortText($0)) }

    variants.append(Variant(name: "向量·整卡平均池化(v1)",
        cardVectors: fullCards.map { meanPool($0, includeSpecial: false) },
        queryVectors: fullQueries.map { meanPool($0, includeSpecial: false) }))
    variants.append(Variant(name: "向量·整卡含特殊token平均",
        cardVectors: fullCards.map { meanPool($0, includeSpecial: true) },
        queryVectors: fullQueries.map { meanPool($0, includeSpecial: true) }))
    variants.append(Variant(name: "向量·首token(CLS)",
        cardVectors: fullCards.map(firstToken),
        queryVectors: fullQueries.map(firstToken)))
    variants.append(Variant(name: "向量·仅标题平均",
        cardVectors: titleCards.map { meanPool($0, includeSpecial: false) },
        queryVectors: fullQueries.map { meanPool($0, includeSpecial: false) }))
    variants.append(Variant(name: "向量·短卡片平均",
        cardVectors: shortCards.map { meanPool($0, includeSpecial: false) },
        queryVectors: fullQueries.map { meanPool($0, includeSpecial: false) }))

    // Centered: subtract the mean card vector to counter anisotropy (all cosines bunched high).
    let baseCards = fullCards.map { meanPool($0, includeSpecial: false) }
    let baseQueries = fullQueries.map { meanPool($0, includeSpecial: false) }
    var mean = [Double](repeating: 0, count: embedding.dimension)
    for v in baseCards { for i in 0..<mean.count { mean[i] += v[i] / Double(baseCards.count) } }
    func centered(_ v: [Double]) -> [Double] { normalize(zip(v, mean).map { $0 - $1 }) }
    variants.append(Variant(name: "向量·整卡平均+中心化",
        cardVectors: baseCards.map(centered), queryVectors: baseQueries.map(centered)))

    let shortBase = shortCards.map { meanPool($0, includeSpecial: false) }
    var shortMean = [Double](repeating: 0, count: embedding.dimension)
    for v in shortBase { for i in 0..<shortMean.count { shortMean[i] += v[i] / Double(shortBase.count) } }
    func shortCentered(_ v: [Double]) -> [Double] { normalize(zip(v, shortMean).map { $0 - $1 }) }
    variants.append(Variant(name: "向量·短卡片+中心化",
        cardVectors: shortBase.map(shortCentered), queryVectors: baseQueries.map(shortCentered)))
} catch {
    emit("## 结论\n向量计算失败：\(error.localizedDescription)"); saveReport(); exit(0)
}
emit("- 全部变体向量计算耗时：\(ms(Date().timeIntervalSince(embedStart)))")

func rankAll(_ variant: Variant) -> [[Ranked]] {
    variant.queryVectors.map { qv in
        dataset.cards.enumerated().map { i, card in
            var dot = 0.0
            for j in 0..<min(qv.count, variant.cardVectors[i].count) { dot += qv[j] * variant.cardVectors[i][j] }
            return Ranked(id: card.id, score: dot)
        }.sorted { $0.score > $1.score }
    }
}
func hybridRank(_ a: [Ranked], _ b: [Ranked]) -> [Ranked] {
    var score: [String: Double] = [:]
    for (i, r) in a.enumerated() { score[r.id, default: 0] += 1 / Double(61 + i) }
    for (i, r) in b.enumerated() { score[r.id, default: 0] += 1 / Double(61 + i) }
    return score.map { Ranked(id: $0.key, score: $0.value) }.sorted { $0.score > $1.score }
}

let rankedVariants = variants.map { (name: $0.name, rankings: rankAll($0)) }
let scored = rankedVariants.map { (name: $0.name, rankings: $0.rankings, metrics: metrics($0.rankings)) }
let best = scored.max { $0.metrics.recall5 < $1.metrics.recall5 }!
let hybrid = zip(lexical, best.rankings).map { pair in hybridRank(pair.0, pair.1) }

emit()
emit("## 评测结果")
emit()
emit("| 方法 | Recall@1 | Recall@3 | Recall@5 | MRR | Primary@1 |")
emit("|---|---:|---:|---:|---:|---:|")
emit(metricLine("词法基线", metrics(lexical)))
for s in scored { emit(metricLine(s.name, s.metrics)) }
emit(metricLine("混合 RRF（词法+最佳向量）", metrics(hybrid)))
emit()
emit("最佳向量变体：\(best.name)")
emit()
emit("判读参考：任一变体 Recall@5 接近或超过词法 0.737，且混合高于词法，说明 Apple 本地向量可用、只是构造方式要选对；若所有变体都远低于词法，说明该模型不适合做语义检索，应转向捆绑专用 embedding 模型或放弃向量、只做词法+同义词+反馈学习。")

emit()
emit("## 逐条查询 Top 5（词法 / 最佳向量 / 混合，✓ 为期望命中）")
for (index, query) in dataset.queries.enumerated() {
    emit()
    emit("### \(query.id) \(query.text)")
    emit("期望：\(query.expected.joined(separator: "、"))")
    for (name, ranked) in [("词法", lexical[index]), ("向量", best.rankings[index]), ("混合", hybrid[index])] {
        emit("- \(name)：" + ranked.prefix(5).map { (query.expected.contains($0.id) ? "✓" : "") + "\($0.id) (\(fmt($0.score)))" }.joined(separator: " | "))
    }
}
saveReport()
print("\n结果已写入 \(outputPath)")
