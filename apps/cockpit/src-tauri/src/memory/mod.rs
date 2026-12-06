//! Memory lifecycle: policy deciding which hidden resources to freeze or sleep.

pub mod manager;
pub mod policy;

pub use manager::MemoryManager;
pub use policy::*;
