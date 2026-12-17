/**
 * seedData.ts — pure catalog for the idempotent seed (no DB/env imports,
 * so it can be unit-tested directly). See seed.ts for how it is applied.
 */

export interface SeedDepartment {
  name: string;
  code: string;
  description: string;
}

export const SEED_DEPARTMENTS: SeedDepartment[] = [
  {
    name: "Artificial Intelligence and Data Science",
    code: "AIDS",
    description: "Artificial Intelligence and Data Science department",
  },
  {
    name: "Computer Science and Engineering",
    code: "CSE",
    description: "Computer Science and Engineering department",
  },
  {
    name: "Electronics and Communication Engineering",
    code: "ECE",
    description: "Electronics and Communication Engineering department",
  },
  {
    name: "Information Technology",
    code: "IT",
    description: "Information Technology department",
  },
];

export interface SeedUnit {
  title: string;
  topics: string[];
}

export interface SeedSubject {
  code: string;
  name: string;
  description: string;
  departmentCode: string;
  semester: number;
  credits: number;
  units: SeedUnit[];
  courseOutcomes: Array<{ code: string; description: string }>;
}

/** AD3501 Deep Learning — AIDS, semester 5, 5 units with real topics. */
export const SEED_SUBJECT: SeedSubject = {
  code: "AD3501",
  name: "Deep Learning",
  description:
    "Deep neural networks, convolutional and recurrent architectures, " +
    "model evaluation, autoencoders and generative models.",
  departmentCode: "AIDS",
  semester: 5,
  credits: 3,
  units: [
    {
      title: "Deep Networks Basics",
      topics: [
        "Perceptron and multilayer perceptron",
        "Activation functions",
        "Backpropagation",
        "Optimization: SGD, momentum and Adam",
        "Regularization and dropout",
        "Weight initialization and batch normalization",
      ],
    },
    {
      title: "CNN",
      topics: [
        "Convolution, filters and feature maps",
        "Pooling and CNN building blocks",
        "CNN architectures: LeNet, AlexNet, VGG and ResNet",
        "Transfer learning and fine-tuning",
        "Data augmentation for images",
      ],
    },
    {
      title: "RNN",
      topics: [
        "Sequence modelling with recurrent networks",
        "Backpropagation through time",
        "Vanishing and exploding gradients",
        "LSTM networks",
        "GRU networks",
        "Bidirectional RNNs and sequence-to-sequence models",
      ],
    },
    {
      title: "Model Evaluation",
      topics: [
        "Train, validation and test splits",
        "Confusion matrix and classification metrics",
        "Precision, recall, F1-score and ROC-AUC",
        "Overfitting, underfitting and bias-variance tradeoff",
        "Cross-validation",
        "Hyperparameter tuning",
      ],
    },
    {
      title: "Autoencoders and Generative Models",
      topics: [
        "Autoencoders and latent representations",
        "Denoising and sparse autoencoders",
        "Variational autoencoders (VAE)",
        "Generative adversarial networks (GAN)",
        "Diffusion models: introduction",
        "Applications of generative models",
      ],
    },
  ],
  courseOutcomes: [
    {
      code: "CO1",
      description:
        "Explain deep network fundamentals and train multilayer " +
        "perceptrons using backpropagation, optimization and regularization.",
    },
    {
      code: "CO2",
      description:
        "Design and apply convolutional neural networks, including " +
        "transfer learning, for image classification tasks.",
    },
    {
      code: "CO3",
      description:
        "Model sequential data using RNN, LSTM and GRU architectures.",
    },
    {
      code: "CO4",
      description:
        "Evaluate deep learning models with appropriate metrics, " +
        "validation strategies and hyperparameter tuning.",
    },
    {
      code: "CO5",
      description:
        "Build autoencoders and describe generative models such as " +
        "VAEs, GANs and diffusion models.",
    },
  ],
};
