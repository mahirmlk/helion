// Render cache — LRU keyed by content fingerprint to skip recomputation of
// wrapped text, ANSI-formatted rows and parsed component trees.

use super::unicode::fnv1a;

pub struct RenderCache<T> {
    cap: usize,
    map: std::collections::HashMap<String, (T, u64)>,
    clock: u64,
    hits: u64,
    misses: u64,
    evictions: u64,
}

impl<T> RenderCache<T> {
    pub fn new(capacity: usize) -> Self {
        RenderCache {
            cap: capacity.max(1),
            map: std::collections::HashMap::new(),
            clock: 0,
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    pub fn get(&mut self, key: &str) -> Option<&T> {
        let entry = self.map.get_mut(key);
        match entry {
            Some(e) => {
                self.hits += 1;
                self.clock += 1;
                e.1 = self.clock;
                Some(&e.0)
            }
            None => {
                self.misses += 1;
                None
            }
        }
    }

    pub fn set(&mut self, key: String, value: T) {
        if self.map.len() >= self.cap && !self.map.contains_key(&key) {
            // Evict the least-recently-touched entry.
            let mut oldest: Option<String> = None;
            let mut oldest_touch = u64::MAX;
            for (k, (_, touch)) in &self.map {
                if *touch < oldest_touch {
                    oldest_touch = *touch;
                    oldest = Some(k.clone());
                }
            }
            if let Some(k) = oldest {
                self.map.remove(&k);
                self.evictions += 1;
            }
        }
        self.clock += 1;
        self.map.insert(key, (value, self.clock));
    }

    pub fn stats(&self) -> (u64, u64, u64, f64) {
        let total = self.hits + self.misses;
        let rate = if total == 0 {
            0.0
        } else {
            self.hits as f64 / total as f64
        };
        (self.hits, self.misses, self.evictions, rate)
    }
}

/// Fingerprint a block for cache keying.
pub fn block_key(prefix: &str, content: &str) -> String {
    format!("{}:{}", prefix, fnv1a(content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lru_evicts_oldest() {
        let mut c: RenderCache<u32> = RenderCache::new(2);
        c.set("a".into(), 1);
        c.set("b".into(), 2);
        let _ = c.get("a");
        c.set("c".into(), 3); // evicts "b"
        assert!(c.get("a").is_some());
        assert!(c.get("b").is_none());
        assert!(c.get("c").is_some());
    }

    #[test]
    fn stats_track_hits_and_misses() {
        let mut c: RenderCache<u32> = RenderCache::new(4);
        c.set("x".into(), 1);
        let _ = c.get("x");
        let _ = c.get("missing");
        let (hits, misses, _, _) = c.stats();
        assert_eq!(hits, 1);
        assert_eq!(misses, 1);
    }
}
