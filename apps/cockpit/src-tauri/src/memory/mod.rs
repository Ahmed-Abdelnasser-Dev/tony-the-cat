//! Memory lifecycle: policy deciding which hidden resources to freeze or sleep.

pub mod manager;
pub mod measure;
pub mod policy;
pub mod usage;

pub use manager::MemoryManager;
pub use policy::*;
